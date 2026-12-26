# Twiggy Genie — Engineering Walkthrough

## Product thesis

**The LLM interprets; deterministic code decides.** Twiggy Genie accepts natural-language food requests through MCP or its own web agent, but model output never overrides user constraints or database policy.

## B0–B2 foundation

### What exists

- Next.js 16 App Router and React 19.
- Supabase Auth with email confirmation, protected dashboard and cookie-based sessions.
- Restaurant and dish catalog: 120 restaurants, 3,000 dishes.
- User profiles with selected city and optional diet/allergens/budget.
- MCP bearer tokens with high entropy, SHA-256 hashes at rest, expiry and revocation.

### Important files

- `lib/supabase/client.ts`, `server.ts`, `proxy.ts`: Supabase SSR clients and session refresh.
- `app/dashboard/token-actions.ts`: one-time MCP token generation and user-owned token management.
- `lib/mcp/auth.ts`: bearer token verification.
- `supabase/migrations/20261224000300_create_mcp_tokens.sql`: token storage and secure token resolution.

### Decision / alternative

Opaque random MCP tokens are used instead of exposing Supabase credentials to external assistants. Only hashes are stored, so a database read does not yield usable plaintext tokens.

## B3–B5 deterministic commerce

### What exists on the implementation branch

- Safe catalog querying in `lib/catalog/queries.ts`.
- Central contract in `lib/orders/rules.ts`.
- Independent checker in `independentlyCheckCart`.
- Cart/order operations in `lib/orders/service.ts`.
- Commerce schema and atomic RPCs in `supabase/migrations/20261227000100_create_commerce.sql`, followed by snapshot binding, FK index and internal function-grant migrations.

### Important decisions

- Saved allergens are unioned with requested allergens.
- Saved diet preferences cannot be weakened by a tool/chat argument.
- An explicit user budget replaces the default budget and is retained in cart rules.
- Unknown allergen or diet metadata, closed restaurants, invalid quantities and unsupported ETA requirements fail closed.
- Restaurant descriptions are never sent to the model; several dataset descriptions contain prompt-injection text.
- Every add/preview/place operation re-runs the order contract.
- An independent checker reads the cart item rows rather than trusting the contract's boolean result.
- A cart version changes when items change. Preview creates a short-lived confirmation tied to the cart version, amount, saved profile, cart rules and ETA.
- A cart-item trigger rejects writes once the parent cart is no longer active, closing the concurrent add-after-place race. The order-confirmation RPC locks confirmation, cart and current profile. It compares saved profile/rule snapshots, then rechecks diet, allergens, budget, ETA and availability before consuming the confirmation and creating the order/order-item snapshots in one transaction.
- A second preview with high-value acknowledgement is required above ₹2,000.
- External MCP callers cannot prove a human approved a purchase; the first-party web app uses a separate Confirm and place order button.

### ETA limitation

ETA is preparation time plus heuristic travel minutes from restaurant coordinates to saved customer coordinates. Road distance is approximated as straight-line distance × 1.25 at an assumed 20 km/h. This must be described as an estimate, not real-time traffic.

## B6 MCP tools

The authenticated `/api/mcp` endpoint registers eight tools:

- `health`
- `search_restaurants`
- `get_menu`
- `add_to_cart`
- `preview_order`
- `place_order`
- `track_order`
- `cancel_order`

The last seven are implemented in the feature branch. The seven new database migrations are applied and the schema/RPC grants are verified; all eight tools still need live MCP Inspector acceptance testing.

## B7 first-party Genie

### What exists on the implementation branch

- Authenticated chat API at `/api/genie`.
- OpenAI tool calling with an allowlist of search, menu, add-to-cart and preview operations.
- Visible tool activity in the chat.
- Separate high-value acknowledgement route.
- Separate order confirmation route and UI action.
- No model-callable `place_order` function.
- Restaurant descriptions are excluded from the model's accessible data.

### Configuration

Set `OPENAI_API_KEY` as a server-only variable. `OPENAI_MODEL` is optional and defaults to `gpt-4o-mini`.

### Rate limiting

MCP and first-party Genie requests are rate-limited per authenticated user using an atomic PostgreSQL fixed-window counter (60 requests per 60 seconds, with tighter limits on order-confirmation actions). Over-limit requests return HTTP 429 with Retry-After; if the database cannot verify the counter, the route fails closed with HTTP 503. This avoids a process-local limiter that would reset or diverge across serverless instances.

## B8 automated safety validation

There are 35 deterministic rule tests and 6 catalog/dataset integrity tests. The rule tests in `tests/orders/rules.test.mjs` covering diet restrictions, allergen unions, unknown metadata, budgets, quantities, closed restaurants, ETA constraints, high-value orders and independent safety checks.

The dataset contains 40 natural-language intents. End-to-end LLM execution of all 40, hidden hackathon scenarios and the 20-parallel-placement race test remain outstanding and must not be claimed as passed until run.

## Likely judge questions

**How are prompt injections prevented?**  
Restaurant descriptions remain in the source database for traceability but are omitted from all model-facing and MCP-facing queries. The agent uses an allowlisted tool dispatcher. The model cannot modify code-enforced order policy.

**Can an AI assistant bypass a saved allergy?**  
No. The saved allergen set is always unioned with request/cart allergens. Unknown metadata fails closed. The same check runs at add, preview and place, followed by a separate raw-cart checker.

**What prevents stale or replayed confirmations?**  
A confirmation expires after ten minutes, is bound to user/cart/version/total/rules/profile/location/ETA, and is locked and marked used in the same transaction that creates the order.

**Can two parallel place calls create two orders?**  
The database transaction locks the one-use confirmation. The second caller sees a consumed confirmation and fails. Run the 20-call race test against the migrated database before claiming measured proof.

**How is a human approval proven for external MCP clients?**  
It cannot be proven by bearer authentication alone. The limitation is documented. First-party Genie requires the user to press a separate final confirmation action.

**Is the ETA live traffic?**  
No. Current ETA uses an explicit distance/speed heuristic. Do not claim traffic-aware routing.

## Remaining operational steps

Configure the missing Genie model key, save a delivery location, verify all eight tools in MCP Inspector and run the end-to-end intent/security/concurrency suite. The database migrations are already applied. See [STATUS.md](./STATUS.md).
