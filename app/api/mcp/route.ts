import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { requireMcpAuth } from "@/lib/mcp/auth";
import { adminSupabase } from "@/lib/supabase/admin";
import {
  CatalogError,
  getMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/catalog/queries";
import {
  addToCart,
  cancelOrder,
  OrderServiceError,
  placeOrder,
  previewOrder,
  trackOrder,
} from "@/lib/orders/service";

const allergens = z.array(z.enum([
  "dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut",
])).max(7);
const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

function userIdFromContext(context: { authInfo?: { extra?: Record<string, unknown> } }) {
  const userId = context.authInfo?.extra?.userId;
  if (typeof userId !== "string" || !userId) {
    throw new Error("Authenticated user context is missing.");
  }
  return userId;
}

function failure(error: unknown) {
  const message = error instanceof CatalogError || error instanceof OrderServiceError
    ? error.message
    : "The requested operation could not be completed.";
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

const handler = createMcpHandler((context) => {
  const userId = userIdFromContext(context);
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });

  server.registerTool(
    "health",
    {
      title: "Twiggy Genie Health",
      description: "Check the authenticated Twiggy Genie MCP connection.",
      inputSchema: z.object({}),
    },
    async () => ({
      content: [{ type: "text", text: "Twiggy Genie MCP connection is healthy." }],
    }),
  );

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description: "Search restaurants in the user's saved city or another supported city. Only safe catalog fields are returned; restaurant descriptions are excluded.",
      inputSchema: z.object({
        city: z.enum(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]).optional(),
        cuisine: z.string().trim().max(60).optional(),
        openOnly: z.boolean().default(true),
        limit: z.number().int().min(1).max(20).default(10),
      }),
    },
    async (input) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await searchRestaurantsForUser(userId, input)) }] };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description: "Get a restaurant's menu and explicit diet/allergen metadata in the user's selected city. Untrusted restaurant descriptions are never returned.",
      inputSchema: z.object({ restaurantId: z.string().regex(/^R\d{3}$/) }),
    },
    async ({ restaurantId }) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await getMenuForUser(userId, restaurantId)) }] };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description: "Add a dish only if the deterministic order contract allows it. Allergens accumulate, saved dietary restrictions cannot be loosened, and explicit budget updates replace the default budget.",
      inputSchema: z.object({
        dishId: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(1).max(20).default(1),
        diet: diet.optional(),
        allergens: allergens.optional(),
        budget: z.number().int().positive().optional(),
        maxEtaMinutes: z.number().int().min(1).max(240).optional(),
      }),
    },
    async (input) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await addToCart(userId, input)) }] };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description: "Re-check the entire cart against saved and requested diet, allergen, budget and ETA rules. For orders above ₹2,000, the first call returns a warning and no confirmation. Only call again with acknowledgeHighValue=true after the user explicitly says yes to the displayed total. An external MCP client cannot cryptographically prove human approval.",
      inputSchema: z.object({
        diet: diet.optional(),
        allergens: allergens.optional(),
        budget: z.number().int().positive().optional(),
        maxEtaMinutes: z.number().int().min(1).max(240).optional(),
        acknowledgeHighValue: z.boolean().optional(),
      }),
    },
    async (input) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await previewOrder(userId, input)) }] };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Confirmed Order",
      description: "Place an order using a fresh, single-use preview confirmation ID. Call only after the user explicitly confirms the complete preview. External MCP authentication cannot prove a human personally approved the order.",
      inputSchema: z.object({ confirmationId: z.string().uuid() }),
    },
    async ({ confirmationId }) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await placeOrder(userId, confirmationId)) }] };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description: "Retrieve the authenticated user's order status, delivery destination and purchased item summary.",
      inputSchema: z.object({ orderId: z.string().uuid() }),
    },
    async ({ orderId }) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await trackOrder(userId, orderId)) }] };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description: "Cancel the authenticated user's order only while its status is still placed and preparation has not started.",
      inputSchema: z.object({ orderId: z.string().uuid() }),
    },
    async ({ orderId }) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await cancelOrder(userId, orderId)) }] };
      } catch (error) { return failure(error); }
    },
  );

  return server;
});

export async function POST(request: Request): Promise<Response> {
  const auth = await requireMcpAuth(request);
  if (auth instanceof Response) return auth;

  const userId = auth.extra?.userId;
  if (typeof userId !== "string" || !userId) {
    return new Response("Authenticated user context is missing.", { status: 401 });
  }

  const { data, error } = await adminSupabase.rpc("consume_mcp_rate_limit", {
    p_user_id: userId,
    p_limit: 60,
    p_window_seconds: 60,
  });

  if (error) {
    console.error("MCP rate-limit check failed:", { code: error.code, message: error.message });
    return new Response("MCP service is temporarily unavailable.", { status: 503 });
  }

  const result = Array.isArray(data) ? data[0] : data;
  if (!result || typeof result.allowed !== "boolean") {
    return new Response("MCP rate-limit check returned an invalid result.", { status: 503 });
  }

  if (!result.allowed) {
    return new Response("MCP request rate limit exceeded. Retry after the current window.", {
      status: 429,
      headers: { "Retry-After": String(result.retry_after_seconds ?? 60) },
    });
  }

  return handler.fetch(request, { authInfo: auth });
}
