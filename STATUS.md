# Twiggy Genie — Project Status

Last updated: 27 December 2026

## Existing verified foundation

- [x] Next.js 16.5.3 App Router and React 19
- [x] Supabase Auth, email confirmation, login/logout and protected dashboard
- [x] Official catalog schema and seed (120 restaurants, 3,000 dishes)
- [x] Profiles with saved city, diet, allergens and budget
- [x] MCP bearer tokens use high-entropy random values; only SHA-256 hashes are stored
- [x] Token expiry, revocation and server-side bearer authentication
- [x] Vercel deployment and production health endpoint verified on 24 December
- [x] Production MCP initialize, tool discovery and authenticated health tool verified on 26 December

## Implementation branch: feat/hackathon-completion

- [x] Server-only Supabase catalog client
- [x] Restaurant search and menu retrieval; descriptions intentionally excluded
- [x] Deterministic order contract for saved/requested diets, allergens, budgets, quantities, restaurant status and ETA limits
- [x] Independent raw-cart food-safety checker
- [x] Eight MCP tools registered: health, search_restaurants, get_menu, add_to_cart, preview_order, place_order, track_order, cancel_order
- [x] Cart persistence with cart-version increments
- [x] Removed two provably redundant database indexes after comparing btree prefix coverage
- [x] Atomic compare-and-swap for cart item writes and rule persistence; concurrent stale writes fail safely
- [x] Confirmation expiry, one-use semantics, profile/rules/ETA binding and server-side high-value acknowledgement bound to the exact preview snapshot
- [x] Transactional order placement and user-scoped order tracking/cancellation RPCs
- [x] Dashboard delivery-address and coordinate editor
- [x] First-party Genie chat API and UI with visible tool activity
- [x] Model cannot call place_order directly; explicit separate UI confirmation required
- [x] 35 deterministic safety/rules tests, 6 official dataset-integrity tests and 15 migration/security/application invariant tests
- [x] Atomic per-user rate limiting for MCP and first-party Genie APIs (60 requests per minute; fail-closed if its database check is unavailable)
- [x] Latest branch-head GitHub Actions passed: dependency install, lint, all 56 tests and production build

## External actions required before production order flow is considered live

- [x] Connected Supabase integration and applied all eleven commerce/security/concurrency migrations
- [x] Applied all eleven commerce, delivery, snapshot, indexing, function-grant, cart-race, atomic acknowledgement, safe-cascade and redundant-index cleanup migrations to connected Supabase project
- [x] Verified commerce tables exist with RLS enabled, no browser grants, and service-role-only order/rate RPCs
- [x] Verified final order transaction binds profile/rules snapshots and independently rechecks diet/allergens/budget/availability
- [ ] Set `OPENAI_API_KEY` as a server-side environment variable locally and in Vercel
- [ ] Save a real delivery address and coordinates for the test user
- [x] Profile query validation is improved; previous diagnostic error path remains available server-side
- [ ] Test all eight MCP tools on the live deployment in MCP Inspector
- [ ] Test 20 parallel placements with one confirmation (expect exactly one order)
- [ ] Test confirmation expiry, changed cart/profile/location, cross-user IDs, closed restaurants, unknown allergens and budget limits
- [ ] Run all 40 supplied intent scenarios end-to-end; current 35 tests are unit-level safety tests, not a completed LLM evaluation run
- [x] Latest branch-head Vercel preview is READY; `/api/health` returns HTTP 200 and database connected
- [ ] Open/review/merge the pull request after remaining live acceptance tests

## Known limitations (state them honestly)

- All eleven commerce migrations are applied to Supabase and schema/grant checks pass.
- All eight MCP tools are registered in code; only the earlier health tool has been live-verified to date.
- The first-party Genie requires `OPENAI_API_KEY`; model tool-calling is implemented but has not yet been exercised against a live provider key.
- ETA is an explicit heuristic estimate (straight-line distance × 1.25 at an assumed 20 km/h, plus preparation time), not live traffic routing.
- The independent checker enforces the core diet/allergen/budget safety invariants; production hidden-test coverage and concurrency tests remain pending.
- Rate limiting and version-checked cart mutations are database-backed; the latest branch deployment still needs live MCP/Genie acceptance tests.
- External MCP clients cannot prove that a human personally approved an order. First-party Genie uses a separate customer confirmation action.

## Security invariants

- Never expose Supabase service-role/secret keys or MCP bearer tokens in source control, browser code or model output.
- All user-owned reads and writes are scoped to the authenticated user ID.
- Restaurant descriptions and untrusted catalog strings never enter model prompts or MCP results.
- Unknown diet/allergen metadata and closed/unknown restaurant availability fail closed.
- Order preview is never treated as order placement; a fresh, single-use confirmation is required.
