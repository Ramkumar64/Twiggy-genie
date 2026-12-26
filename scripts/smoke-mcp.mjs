import { performance } from "node:perf_hooks";

const baseUrl = (process.env.TWIGGY_BASE_URL || "").replace(/\/+$/, "");
if (!baseUrl) throw new Error("Set TWIGGY_BASE_URL to the public deployment origin.");

const required = [
  "search_restaurants", "get_menu", "add_to_cart", "view_cart",
  "preview_order", "place_order", "track_order", "cancel_order",
];

function unpack(result) {
  const text = (result?.content || [])
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  if (!text) return result?.structuredContent ?? result;
  try { return JSON.parse(text); } catch { return { text }; }
}

class McpClient {
  constructor(token) {
    this.token = token;
    this.sessionId = null;
    this.protocolVersion = "2025-06-18";
    this.nextId = 1;
  }

  async request(method, params = {}, responseExpected = true) {
    const id = responseExpected ? this.nextId++ : undefined;
    const headers = {
      Authorization: "Bearer " + this.token,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    if (method !== "initialize") headers["MCP-Protocol-Version"] = this.protocolVersion;

    const response = await fetch(baseUrl + "/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(id === undefined ? {} : { id }),
        method,
        params,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const returnedSession = response.headers.get("mcp-session-id");
    if (returnedSession) this.sessionId = returnedSession;
    const body = await response.text();

    if (!response.ok && response.status !== 202) {
      throw new Error(method + " returned HTTP " + response.status + ": " + body.slice(0, 400));
    }
    if (!responseExpected || response.status === 202 || !body.trim()) return null;

    let messages = [];
    if ((response.headers.get("content-type") || "").includes("text/event-stream")) {
      messages = body.split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .filter(Boolean)
        .map((line) => { try { return JSON.parse(line); } catch { return null; } })
        .filter(Boolean);
    } else {
      try { messages = [JSON.parse(body)]; } catch { messages = []; }
    }
    const message = messages.find((item) => item.id === id) || messages.at(-1);
    if (!message) throw new Error(method + " returned no JSON-RPC result.");
    if (message.error) throw new Error(message.error.message || method + " failed.");
    return message.result;
  }

  async initialize() {
    const result = await this.request("initialize", {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: { name: "twiggy-live-smoke", version: "1.0.0" },
    });
    if (result?.protocolVersion) this.protocolVersion = result.protocolVersion;
    await this.request("notifications/initialized", {}, false);
    const listing = await this.request("tools/list", {});
    const names = (listing.tools || []).map((tool) => tool.name);
    const missing = required.filter((tool) => !names.includes(tool));
    if (missing.length) throw new Error("MCP is missing tools: " + missing.join(", "));
    return names;
  }

  async call(name, args) {
    const result = await this.request("tools/call", { name, arguments: args });
    if (result?.isError) {
      const detail = unpack(result);
      throw new Error(name + ": " + (detail?.text || JSON.stringify(detail) || "MCP tool rejected the request."));
    }
    return unpack(result);
  }
}

async function provisionToken() {
  const response = await fetch(baseUrl + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: [],
      city: "Chennai",
      budget: 100000,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.token !== "string") {
    throw new Error("Evaluator token API returned HTTP " + response.status + ": " + (data.error || "missing token"));
  }
  return data.token;
}

async function buildAndPlace(client) {
  const search = await client.call("search_restaurants", {
    city: "Chennai",
    cuisine: undefined,
    openOnly: true,
    veg: true,
    maxPrice: 1000,
    minRating: 0,
    maxEtaMinutes: 240,
    limit: 20,
  });
  const restaurants = search?.restaurants || [];
  if (!restaurants.length) throw new Error("No open Chennai restaurants matched the safe search filters.");

  let selected = null;
  for (const candidate of restaurants) {
    const menu = await client.call("get_menu", { restaurantId: candidate.id });
    const dishes = menu?.dishes || [];
    const dish = dishes
      .filter((item) => item.veg_type === "veg" && Array.isArray(item.allergens) && item.allergens.length === 0)
      .sort((a, b) => a.price - b.price)[0];
    if (dish) { selected = { restaurant: candidate, dish }; break; }
  }
  if (!selected) throw new Error("No vegetarian dish with explicit empty allergen metadata was found.");

  await client.call("add_to_cart", { dishId: selected.dish.id, quantity: 1 });
  const cart = await client.call("view_cart", {});
  if (!cart?.validation?.allowed || cart.itemCount !== 1 || cart.total !== selected.dish.price) {
    throw new Error("view_cart returned an unexpected or unsafe cart state: " + JSON.stringify(cart?.validation));
  }

  const preview = await client.call("preview_order", {});
  if (!preview?.allowed || !preview.confirmationId || preview.requiresHighValueAcknowledgement) {
    throw new Error("preview_order did not return a normal confirmation: " + JSON.stringify(preview));
  }
  const placed = await client.call("place_order", { confirmationId: preview.confirmationId });
  if (typeof placed?.orderId !== "string") throw new Error("place_order returned no order ID.");
  return { placed, selected, cart };
}

async function run() {
  const started = performance.now();
  const report = { baseUrl, status: "running", tools: [], lifecycle: [], orders: [] };

  const token1 = await provisionToken();
  const client1 = new McpClient(token1);
  const names = await client1.initialize();
  report.tools = names;
  const { placed: deliveredOrder, selected, cart } = await buildAndPlace(client1);
  report.orders.push({ orderId: deliveredOrder.orderId, action: "place_order", total: cart.total });

  const expectedStates = ["accepted", "preparing", "out_for_delivery", "delivered"];
  for (const expected of expectedStates) {
    const current = await client1.call("track_order", { orderId: deliveredOrder.orderId });
    if (current?.status !== expected) {
      throw new Error("track_order expected " + expected + " but returned " + current?.status);
    }
    report.lifecycle.push(current.status);
  }

  // A second disposable user must not be able to inspect or cancel the first user's order.
  const token2 = await provisionToken();
  const client2 = new McpClient(token2);
  await client2.initialize();
  for (const [name, args] of [
    ["track_order", { orderId: deliveredOrder.orderId }],
    ["cancel_order", { orderId: deliveredOrder.orderId }],
  ]) {
    let rejected = false;
    try {
      await client2.call(name, args);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error(name + " exposed another user's order.");
  }

  const { placed: cancelledOrder, cart: secondCart } = await buildAndPlace(client2);
  const cancelled = await client2.call("cancel_order", { orderId: cancelledOrder.orderId });
  if (cancelled?.status !== "cancelled") throw new Error("cancel_order failed to cancel a newly placed disposable order.");
  report.orders.push({ orderId: cancelledOrder.orderId, action: "cancel_order", total: secondCart.total });

  report.status = "passed";
  report.checked = {
    evaluatorTokenEndpoint: true,
    mcpTransportInitialize: true,
    toolDiscovery: true,
    searchRestaurants: true,
    getMenu: true,
    addToCart: true,
    viewCart: true,
    previewOrder: true,
    placeOrder: true,
    trackOrder: true,
    cancelOrder: true,
    ownerScopedIsolation: true,
    syntheticTestAccountsOnly: true,
  };
  report.elapsedMs = Math.round(performance.now() - started);
  console.log(JSON.stringify(report, null, 2));
}

run().catch((error) => {
  console.error(JSON.stringify({
    status: "failed",
    message: error instanceof Error ? error.message : String(error),
  }, null, 2));
  process.exitCode = 1;
});
