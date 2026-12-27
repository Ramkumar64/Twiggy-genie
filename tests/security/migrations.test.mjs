import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const commerce = read("supabase/migrations/20261227000100_create_commerce.sql");
const snapshot = read("supabase/migrations/20261227000400_validate_order_snapshot_in_transaction.sql");
const rateLimit = read("supabase/migrations/20261227000300_add_mcp_rate_limit.sql");
const grants = read("supabase/migrations/20261227000600_restrict_internal_function_execution.sql");
const finalSnapshot = read("supabase/migrations/20261227000700_tighten_order_snapshot_validation.sql");
const cartMutationGuard = read("supabase/migrations/20261227000800_reject_mutations_on_placed_cart.sql");
const atomicCart = read("supabase/migrations/20261227000900_atomic_cart_and_high_value_ack.sql");
const cascadeGuard = read("supabase/migrations/20261227001000_allow_safe_cart_cascade_and_lock_profile.sql");
const orderService = read("lib/orders/service.ts");
const genieAckRoute = read("app/api/genie/acknowledge-high-value/route.ts");
const genieClient = read("app/genie/genie-chat.tsx");
const profileActions = read("app/dashboard/profile-actions.ts");
const setup = read("supabase/SETUP_COMMERCE.sql");
const indexCleanup = read("supabase/migrations/20261227001100_remove_redundant_indexes.sql");
const evalAndSimulator = read("supabase/migrations/20261227001200_add_eval_tokens_and_order_simulator.sql");
const foodPreferences = read("supabase/migrations/20261227120101_require_default_food_budget.sql");
const mcpRoute = read("app/api/mcp/route.ts");
const genieRoute = read("app/api/genie/route.ts");
const catalogQueries = read("lib/catalog/queries.ts");

test("commerce schema binds a one-use confirmation to exact profile and rules snapshots", () => {
  assert.match(snapshot, /rules_snapshot jsonb not null/);
  assert.match(snapshot, /profile_snapshot jsonb not null/);
  assert.match(snapshot, /rules_snapshot is distinct from v_cart.rules/);
  assert.match(snapshot, /profile_snapshot is distinct from jsonb_build_object/);
});

test("final order transaction checks diet, allergens, budget and restaurant availability", () => {
  assert.match(finalSnapshot, /v_profile.diet/);
  assert.match(finalSnapshot, /v_profile.allergens/);
  assert.match(finalSnapshot, /v_effective_budget/);
  assert.match(finalSnapshot, /r.is_open is not true/);
  assert.match(finalSnapshot, /v_max_eta/);
  assert.match(finalSnapshot, /d.allergens is null/);
});

test("order and rate-limit RPCs use invoker security and service-role-only grants", () => {
  assert.match(commerce, /security invoker/i);
  assert.match(rateLimit, /security invoker/i);
  assert.match(commerce, /revoke all on function public.place_order_with_confirmation[\s\S]*?from public, anon, authenticated/i);
  assert.match(rateLimit, /grant execute on function public.consume_mcp_rate_limit[\s\S]*?to service_role/i);
});

test("delivery coordinate constraint requires both coordinates or neither", () => {
  const delivery = read("supabase/migrations/20261227000200_harden_delivery_coordinates.sql");
  assert.match(delivery, /delivery_lat is null and delivery_lng is null/);
  assert.match(delivery, /delivery_lat is not null and delivery_lng is not null/);
});

test("internal trigger functions and bearer resolver are server-only", () => {
  assert.ok(grants.includes("revoke all on function public.handle_new_user()"));
  assert.ok(grants.includes("revoke all on function public.rls_auto_enable()"));
  assert.ok(grants.includes("from public, anon, authenticated;"));
  assert.ok(grants.includes("grant execute on function public.handle_new_user() to supabase_auth_admin;"));
  assert.ok(grants.includes("revoke all on function public.resolve_mcp_token(text)"));
  assert.ok(evalAndSimulator.includes("revoke all on function public.resolve_mcp_token(text)"));
  assert.ok(evalAndSimulator.includes("grant execute on function public.resolve_mcp_token(text)"));
  assert.ok(grants.includes("alter function public.health_check()"));
  assert.match(grants, /search_path/);
});

test("restaurant catalog queries do not select untrusted restaurant descriptions", () => {
  const selections = catalogQueries.split(".select(").slice(1).map((part) => part.split(")")[0]);
  assert.ok(selections.length > 0);
  assert.ok(selections.every((selection) => !selection.toLowerCase().includes("description")));
});

test("first-party Genie does not expose a model-callable place-order tool", () => {
  assert.doesNotMatch(genieRoute, /name:\s*["']place_order["']/);
  assert.match(genieRoute, /The model cannot place orders directly|Never claim an order was placed/i);
  assert.match(mcpRoute, /place_order/);
});

test("cart item mutations fail if checkout already placed the cart", () => {
  assert.match(cartMutationGuard, /status = 'active'/);
  assert.match(cartMutationGuard, /v_updated <> 1/);
  assert.match(cartMutationGuard, /errcode = '55000'/);
});

test("cart mutations and rule updates are atomic and version-checked", () => {
  assert.match(atomicCart, /public\.upsert_cart_item_with_rules/);
  assert.match(atomicCart, /public\.save_cart_rules/);
  assert.match(atomicCart, /for update/);
  assert.match(atomicCart, /v_cart\.version <> p_expected_version/);
  assert.match(atomicCart, /using errcode = '40001'/);
  assert.match(orderService, /rpc\("upsert_cart_item_with_rules"/);
  assert.match(orderService, /rpc\("save_cart_rules"/);
  assert.doesNotMatch(orderService, /from\("cart_items"\)\.upsert/);
});

test("high-value acknowledgement is bound to preview snapshots and cart state", () => {
  assert.match(atomicCart, /public\.acknowledge_high_value_confirmation/);
  assert.match(atomicCart, /rules_snapshot is distinct from v_cart\.rules/);
  assert.match(atomicCart, /profile_snapshot is distinct from jsonb_build_object/);
  assert.match(atomicCart, /v_total <= 2000/);
  assert.match(genieAckRoute, /acknowledgeHighValueOrder/);
  assert.match(genieClient, /acknowledgementId/);
  assert.match(orderService, /acknowledge_high_value_confirmation/);
});

test("cart version trigger allows FK cascades but blocks mutations on placed carts", () => {
  assert.match(cascadeGuard, /tg_op = 'DELETE' and not exists/);
  assert.match(cascadeGuard, /Cart association cannot be changed/);
  assert.match(cascadeGuard, /Cart is no longer active/);
});

test("atomic cart upsert locks the selected profile row before validating city", () => {
  assert.match(cascadeGuard, /where id = p_user_id for share/);
  assert.match(cascadeGuard, /revoke all on function public\.upsert_cart_item_with_rules/);
  assert.match(cascadeGuard, /grant execute on function public\.upsert_cart_item_with_rules[\s\S]*?to service_role/);
});

test("profile coordinate action rejects blank coordinates instead of treating them as zero", () => {
  assert.match(profileActions, /!rawLat\.trim\(\)/);
  assert.match(profileActions, /!rawLng\.trim\(\)/);
});

test("redundant indexes are removed without dropping useful lookup indexes", () => {
  assert.match(indexCleanup, /drop index if exists public\.cart_items_cart_idx/i);
  assert.match(indexCleanup, /drop index if exists public\.restaurants_city_idx/i);
  assert.doesNotMatch(indexCleanup, /drop index if exists public\.cart_items_pkey/i);
  assert.doesNotMatch(indexCleanup, /drop index if exists public\.restaurants_open_city_idx/i);
});

test("one-run setup script includes all applied commerce migrations", () => {
  for (let day = 1; day <= 13; day += 1) {
    const stamp = String(day).padStart(2, "0");
    assert.ok(setup.includes(`2026122700${stamp}00_`), `Missing migration 2026122700${stamp}00`);
  }
  assert.ok(setup.includes("20261227120101_require_default_food_budget.sql"), "Missing applied profile preferences migration");
});


test("profile preferences use a safe default budget, enforce a cart guard and clear old city coordinates", () => {
  assert.match(foodPreferences, /alter column budget set default 500/);
  assert.match(foodPreferences, /alter column budget set not null/);
  assert.ok(foodPreferences.includes("revoke update on table public.profiles from public, anon, authenticated"));
  assert.match(profileActions, /rpc\("save_delivery_location"/);
  assert.match(foodPreferences, /public\.save_delivery_location/);
  assert.match(foodPreferences, /Finish your active cart before changing delivery location/);
  assert.match(foodPreferences, /revoke all on function public\.save_delivery_location[\s\S]*?from public, anon, authenticated/);
  assert.match(foodPreferences, /grant execute on function public\.save_delivery_location[\s\S]*?to service_role/);
  assert.match(foodPreferences, /from public\.carts[\s\S]*?for update/);
  assert.match(foodPreferences, /Finish your active cart before changing food preferences/);
  assert.match(foodPreferences, /delivery_address = null[\s\S]*?delivery_lat = null[\s\S]*?delivery_lng = null/);
  assert.match(foodPreferences, /revoke all on function public\.save_food_preferences[\s\S]*?from public, anon, authenticated/);
  assert.match(foodPreferences, /grant execute on function public\.save_food_preferences[\s\S]*?to service_role/);
  assert.match(setup, /save_food_preferences/);
});
