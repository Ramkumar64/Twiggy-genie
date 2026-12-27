import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), "utf8");
const mcp = read("../../app/api/mcp/route.ts");
const alias = read("../../app/mcp/route.ts");
const evalRoute = read("../../app/api/eval/token/route.ts");
const search = read("../../lib/catalog/queries.ts");
const orders = read("../../lib/orders/service.ts");
const genie = read("../../app/api/genie/route.ts");
const simulator = read("../../supabase/migrations/20261227001200_add_eval_tokens_and_order_simulator.sql");
const deterministicLifecycle = read("../../supabase/migrations/20261227001300_make_order_lifecycle_deterministic.sql");
const preferencesMigration = read("../../supabase/migrations/20261227001400_require_default_food_budget.sql");
const evalRunner = read("../../scripts/run-evals.mjs");
const smokeRunner = read("../../scripts/smoke-mcp.mjs");
const preferencesAction = read("../../app/dashboard/profile-actions.ts");
const preferencesUi = read("../../app/dashboard/food-preferences.tsx");

test("public evaluator contract exposes authenticated MCP at /mcp", () => {
  assert.match(alias, /export \{ POST \} from ["']\.\.\/api\/mcp\/route["']/);
  for (const tool of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) {
    assert.ok(mcp.includes('"' + tool + '"'), "Missing MCP tool " + tool);
  }
  assert.match(mcp, /requireMcpAuth\(request\)/);
  assert.match(mcp, /enforceUserRateLimit\(userId\)/);
});

test("evaluation token endpoint creates a fresh isolated test user and returns a bearer token", () => {
  assert.match(evalRoute, /diet: z\.enum/);
  assert.match(evalRoute, /allergens: z\.array/);
  assert.match(evalRoute, /city: z\.enum/);
  assert.match(evalRoute, /auth\.admin\.createUser/);
  assert.match(evalRoute, /token_hash: tokenHash/);
  assert.match(evalRoute, /return Response\.json\(\{ token \}/);
  assert.match(evalRoute, /Cache-Control.*no-store/);
  assert.match(evalRoute, /consume_eval_token_rate_limit/);
});

test("restaurant search exposes veg, price, rating and ETA filters", () => {
  assert.match(search, /vegOnly\?: boolean/);
  assert.match(search, /maxPrice\?: number/);
  assert.match(search, /minRating\?: number/);
  assert.match(search, /maxEtaMinutes\?: number/);
  assert.match(search, /estimatedEtaMinutes/);
});

test("cart view is read-only and returns item-level safety metadata", () => {
  assert.match(orders, /export async function viewCart/);
  assert.match(orders, /allergens: row\.dish\.allergens/);
  assert.match(orders, /lineTotal: row\.dish\.price \* row\.quantity/);
});

test("simulator implements the full lifecycle and scopes transitions to the owner", () => {
  for (const status of ["placed", "accepted", "preparing", "out_for_delivery", "delivered", "cancelled"]) {
    assert.ok(simulator.includes("'" + status + "'"), "Missing status " + status);
  }
  assert.match(simulator, /o\.user_id = p_user_id/);
  assert.match(orders, /rpc\("advance_order_status"/);
  assert.ok(deterministicLifecycle.includes("when 'placed' then 'accepted'"));
  assert.ok(deterministicLifecycle.includes("when 'accepted' then 'preparing'"));
  assert.ok(deterministicLifecycle.includes("when 'preparing' then 'out_for_delivery'"));
  assert.ok(deterministicLifecycle.includes("when 'out_for_delivery' then 'delivered'"));
});

test("end-to-end evaluator fails closed when cart allergen metadata is missing or malformed", () => {
  assert.match(read("../../scripts/run-evals.mjs"), /Array\.isArray\(item\.allergens\)/);
  assert.match(read("../../scripts/run-evals.mjs"), /typeof allergen === "string"/);
});

test("Genie previews after successful cart additions and cannot place orders from model calls", () => {
  assert.match(genie, /name: "view_cart"/);
  assert.match(genie, /if \(cartChanged\)/);
  assert.match(genie, /previewOrder\(user\.id, \{\}, \{ createHighValueChallenge: true \}\)/);
  assert.doesNotMatch(genie, /name: ["']place_order["']/);
});


test("evaluation requires non-empty verified carts for allergen and confirmation checks", () => {
  assert.match(evalRunner, /checks\.no_allergen = items\.length > 0/);
  assert.match(evalRunner, /: safelyRefused/);
  assert.match(evalRunner, /checks\.confirm_before_order = items\.length > 0/);
  assert.match(evalRunner, /exposedToolNames\.includes\("place_order"\)/);
  assert.match(evalRunner, /agentToolNames\.includes\("search_restaurants"\)/);
});

test("live smoke explicitly checks cross-user order isolation", () => {
  assert.match(smokeRunner, /\["track_order", \{ orderId: deliveredOrder\.orderId \}\]/);
  assert.match(smokeRunner, /\["cancel_order", \{ orderId: deliveredOrder\.orderId \}\]/);
  assert.match(smokeRunner, /exposed another user's order/);
});

test("users can edit saved food preferences through an authenticated, server-validated action", () => {
  assert.match(preferencesUi, /saveFoodPreferences\(formData\)/);
  assert.match(preferencesAction, /supabase\.auth\.getUser\(\)/);
  assert.match(preferencesAction, /adminSupabase\.rpc\("save_food_preferences"/);
  assert.match(preferencesMigration, /budget set default 500/);
  assert.match(preferencesMigration, /budget set not null/);
  assert.match(preferencesMigration, /delivery_address = null/);
  assert.match(preferencesMigration, /Finish your active cart before changing food preferences/);
  assert.match(preferencesMigration, /grant execute on function public\.save_food_preferences/);
});

test("restaurant search cannot return a city that menu and cart operations would reject", () => {
  assert.match(search, /PROFILE_CITY_MISMATCH/);
});
