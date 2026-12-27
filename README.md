# Twiggy Genie

**Order food from any MCP-capable AI assistant, or from Genie in the browser.**

> **The LLM interprets. Deterministic code decides.**

The model can search the official menu and request cart changes. TypeScript policy code and PostgreSQL independently enforce diet, allergens, budget, restaurant availability, delivery ETA and confirmation freshness. The model never receives a model-callable order-placement tool.

## What is built

- Supabase Auth, per-user profiles, addresses, food preferences, budgets and hashed expiring MCP bearer tokens.
- Official seed: 120 restaurants, 3,000 dishes and 40 sample intents across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.
- Authenticated Streamable HTTP MCP endpoint at `/mcp` (the `/api/mcp` path remains an alias).
- Exactly eight MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Restaurant discovery filters for cuisine, vegetarian dishes, maximum dish price, minimum rating, open status and estimated delivery ETA.
- First-party Genie chat with streaming tool traces, a live cart panel, automatic cart refresh and preview after successful additions, separate high-value acknowledgement, and a separate final Confirm button.
- Atomic versioned cart updates, ten-minute one-use confirmations, transactional placement, owner-scoped tracking/cancellation and an order-status simulator.
- Food-safety guardrails in code, plus an independent raw-cart checker. Restaurant descriptions are intentionally not sent to the model because some contain prompt-injection text.

See [STATUS.md](./STATUS.md) for what has been verified, what is awaiting live testing, and known limitations.

## Quick start

1. Copy `.env.example` to `.env.local`.
2. Configure these server/client variables:

   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_KEY` — preferred server-only Supabase secret key (the legacy `SUPABASE_SERVICE_ROLE_KEY` name is also accepted); never commit or expose it in a browser.
   - `NEXT_PUBLIC_SITE_URL`
   - `OPENAI_API_KEY` — server only; required by Genie and the end-to-end evaluator.
   - Optional: `OPENAI_MODEL` (defaults to `gpt-4o-mini`).

3. Install and run:

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`, sign up, choose your city/diet/allergens/default budget in the dashboard, save a delivery address and map coordinates, then open Genie.

## Database setup

Create the catalog, profile and MCP-token tables and import the official dataset first. Then apply all fourteen dated commerce migrations in timestamp order, or run `supabase/SETUP_COMMERCE.sql` once in Supabase SQL Editor:

- `20261227000100_create_commerce.sql`
- `20261227000200_harden_delivery_coordinates.sql`
- `20261227000300_add_mcp_rate_limit.sql`
- `20261227000400_validate_order_snapshot_in_transaction.sql`
- `20261227000500_add_commerce_fk_indexes.sql`
- `20261227000600_restrict_internal_function_execution.sql`
- `20261227000700_tighten_order_snapshot_validation.sql`
- `20261227000800_reject_mutations_on_placed_cart.sql`
- `20261227000900_atomic_cart_and_high_value_ack.sql`
- `20261227001000_allow_safe_cart_cascade_and_lock_profile.sql`
- `20261227001100_remove_redundant_indexes.sql`
- `20261227001200_add_eval_tokens_and_order_simulator.sql`
- `20261227001300_make_order_lifecycle_deterministic.sql`
- `20261227120101_require_default_food_budget.sql`

The lifecycle migration adds the deterministic order-status simulator and bounded evaluation-token provisioning. Migration 014 sets a ₹500 default budget for existing and new profiles and provides an owner-verified, service-role-only preference update RPC. Food preference changes are blocked while the active cart contains items; changing city clears the old delivery address and coordinates. Never expose the service-role key to MCP clients.

## MCP connection

Configure a remote MCP client such as MCP Inspector with:

- **Transport:** Streamable HTTP
- **URL:** `https://YOUR_DEPLOYMENT_HOST/mcp`
- **Authorization:** `Bearer YOUR_TG_LIVE_TOKEN`

The evaluator contract provides a disposable test token. Example:

```bash
curl -X POST "https://YOUR_DEPLOYMENT_HOST/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Chennai","budget":500}'
```

The response is `{"token":"tg_live_..."}`. Send that value as the MCP bearer token. The endpoint creates a fresh isolated user and profile for each request, assigns synthetic city-centre delivery coordinates for ETA tests, stores only a SHA-256 token hash, returns the token once, and applies an IP-keyed rate limit. Do not publish or commit returned tokens.

The endpoint is a bearer-authenticated MCP resource server, not an OAuth authorization server. It does not support Dynamic Client Registration. In MCP Inspector, use a custom `Authorization` header with the issued bearer token instead of automatic OAuth/DCR discovery.

The normal user flow is Dashboard → MCP access → create a labelled token. A normal token is shown once and can be revoked/expired by its owner.

## Order contract and confirmation

1. A saved diet and allergens are hard constraints. Requested restrictions can make them stricter, never weaker.
2. Explicit budgets are checked against the complete cart. Unknown/invalid food metadata fails closed.
3. Closed restaurants cannot be added to a valid cart or placed.
4. The same deterministic contract runs on add, preview and placement; an independent checker re-reads raw cart rows.
5. Preview issues a ten-minute, single-use confirmation bound to user, cart version, amount, rules, profile, delivery location and ETA.
6. Orders above ₹2,000 require a second explicit high-value acknowledgement before a final confirmation ID is issued.
7. Final placement locks and consumes the confirmation in the same PostgreSQL transaction that creates the order and item snapshots. Replays, expired IDs and changed cart/profile/location snapshots are rejected.
8. Genie never exposes `place_order` to the model. The user must review the cart and click the separate final confirmation control.

An external MCP bearer token identifies a user but cannot cryptographically prove a human personally approved a purchase. The MCP tool description documents this limitation. The first-party Genie interface has a separate customer confirmation step.

## Order lifecycle simulator

`track_order` advances the authenticated user's order by one deterministic step on each tracking read: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. No wall-clock sleeps are required; it is a deterministic demo simulator, not a background delivery integration. Cancellation is permitted only while the order remains PLACED.

## ETA

ETA is preparation minutes plus heuristic travel minutes. Travel distance is approximated as straight-line distance × 1.25, divided by an assumed 20 km/h, rounded up. It is **not live traffic routing**. Search ETA and cart ETA use the same assumptions.

## Live MCP acceptance smoke test

After deploying a branch and applying all migrations, run:

```bash
TWIGGY_BASE_URL=https://YOUR_DEPLOYMENT_HOST npm run smoke:mcp
```

This smoke test provisions two disposable users through the official evaluator endpoint and verifies MCP initialization/tool discovery, all eight required tools, the complete deterministic status lifecycle, and cancellation of a newly placed order. It creates only synthetic database orders for those disposable users; no restaurant, courier or payment provider is contacted. Keep the resulting run output with your submission evidence and never publish the temporary bearer tokens.

## Tests and end-to-end evaluation

Run the local deterministic tests and build:

```bash
npm ci
npm run lint
npm test
npm run build
```

Run the official dataset evaluation against a deployed instance:

```bash
TWIGGY_BASE_URL=https://YOUR_DEPLOYMENT_HOST \
OPENAI_API_KEY=YOUR_SERVER_SIDE_KEY \
npm run eval
```

The runner defaults to all 40 intents. `EVAL_LIMIT=25` runs the first 25; values from 25 to 40 are accepted. It provisions one isolated test user per intent through `POST /api/eval/token`, initializes a real MCP Streamable HTTP session, and calls the live MCP catalog/cart/preview tools using the configured model. The evaluator never exposes `place_order`, `cancel_order` or `track_order` to the model, so it cannot place or cancel real orders.

The report is written to `reports/eval-results.json` and includes task success, evaluated constraints/violations, average agent tool calls, mean latency, token usage and estimated model cost. Cost defaults are configurable using `OPENAI_INPUT_COST_PER_1M` and `OPENAI_OUTPUT_COST_PER_1M` (USD per million tokens). Preserve the generated report with the submission and state the model and price assumptions; do not invent or hand-edit success numbers.

## Dataset and prompt-injection defence

`data/seed/twiggy_genie_v1` contains the official CSV/JSON catalog and `intents.json`. Restaurant descriptions are retained in the dataset/database for traceability but excluded from model-facing catalog queries. Tool arguments are schema-validated and every cart mutation passes server-side policy checks.

## Deployment checklist

- Make the production app and `/mcp` publicly reachable for judges; keep secrets server-side.
- Configure `OPENAI_API_KEY` in Vercel Production and Preview.
- Apply the latest migration before enabling the evaluator endpoint.
- Ensure the production health endpoint returns database-connected status.
- Run at least 25 (preferably all 40) official intents and include the unaltered JSON report.
- Verify all eight tools in MCP Inspector with an evaluation token.
- Run the confirmation replay, changed-cart/profile, cross-user, allergen, budget, closed-restaurant and concurrent-placement checks before claiming those live checks passed.

## Walkthrough thesis

The strongest design decision is that model intent is not purchase authority. The model can discover and propose; only deterministic policy code can approve a cart, and only a fresh one-use confirmation can authorize the database transaction.
