# Twiggy Genie — Architecture

## Product rule

**The LLM interprets; deterministic code decides.** Genie and external MCP assistants can discover the catalog and request cart changes, but model-generated text cannot override saved user restrictions or authorize an order.

## Stack

- Next.js App Router and React
- Supabase Auth and PostgreSQL
- MCP Streamable HTTP with typed Zod tools
- OpenAI Chat Completions tool-calling agent (server-side API key)
- Shared deterministic order service used by MCP and first-party Genie

## Request flows

### Browser authentication

Browser → Next.js App Router → Supabase SSR cookie client → Supabase Auth/PostgreSQL.

A user profile stores city, diet, allergens, default budget, delivery address and coordinates. Carts, order confirmations and orders are scoped to the authenticated user UUID.

### Remote MCP

AI assistant → `POST /mcp` → bearer validation → SHA-256 token hash lookup by the server-only service-role client → user UUID in MCP context → shared catalog/order services → Supabase.

`/api/mcp` remains a compatibility alias. MCP tokens are cryptographically random, are shown once, and only hashes are persisted. Expiry and revocation are checked on each request.

The eight tools are exactly:

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

Search can filter city, cuisine, open status, vegetarian dishes, maximum dish price, minimum rating and estimated ETA. Menu and restaurant responses omit restaurant descriptions entirely.

### Evaluation token API

`POST /api/eval/token` validates the official diet/allergen/city/budget profile, consumes an IP-keyed rate-limit slot, creates a fresh Supabase Auth user, saves a synthetic delivery location based on the selected city's dataset centroid, and creates a 90-day MCP bearer token. Only the SHA-256 token hash is stored; the response returns the bearer once with `Cache-Control: no-store`. This endpoint is specifically for external evaluation, not normal account signup.

### First-party Genie

Browser chat → authenticated `POST /api/genie` (SSE) → OpenAI tool-calling model → allowlisted server-side dispatcher → same catalog/order services used by MCP.

The model can search, inspect menus, add items, view the cart and request a preview. After successful cart additions, the server refreshes the cart and generates a preview if the model did not already do so. The UI shows visible tool activity and a live cart side panel. A separate explicit high-value acknowledgement is required above ₹2,000, followed by a separate final Confirm and place order action. The model never receives a `place_order` tool.

## Deterministic order contract

The central function is `checkOrder(user, cart, rules)`. It checks:

- Saved and requested diets; a requested diet cannot loosen the saved diet.
- Union of saved and requested allergens.
- Saved/default or explicitly requested budget.
- Non-empty cart, valid quantity and price metadata.
- Restaurant open status.
- ETA limits; unknown ETA fails when a maximum is requested.
- Explicit diet/allergen metadata; unknown or invalid metadata fails closed.

Each cart add, preview and final placement checks the whole cart. A second independent checker validates raw cart rows. Restaurant descriptions are never selected for LLM prompts or MCP results, avoiding data-driven prompt injection.

## Cart, confirmation and transaction

- One active cart per user; item writes and rules updates are atomic and version-checked.
- Preview creates a ten-minute, one-use confirmation bound to user, cart ID/version, total, cart rules, saved profile, delivery location and ETA.
- Orders above ₹2,000 require a distinct acknowledgement transition on the exact preview snapshot.
- `place_order_with_confirmation` locks confirmation, cart and profile, verifies expiry, one-use state, version and snapshots, and rechecks diet/allergens/budget/ETA/availability inside the same database transaction that creates order and item snapshots.
- A stale, expired, modified or already consumed confirmation cannot place an order.
- Tracking and cancellation queries require both order ID and authenticated user ID. Cancellation is permitted only while status is PLACED.

## Lifecycle simulator

The migration adds `advance_order_status(user_id, order_id)`, which is callable only by the service role and always scopes by owner. On `track_order`, elapsed time since creation deterministically advances the order through PLACED (0 s), ACCEPTED (10 s), PREPARING (25 s), OUT_FOR_DELIVERY (50 s), and DELIVERED (75 s). Cancelled and delivered states are terminal. This is a polling-driven hackathon simulator, not a background worker or real courier integration.

## ETA model

ETA = dish preparation time + estimated travel time. Travel distance is approximated as straight-line distance × 1.25, then divided by 20 km/h and rounded up. This is an explicit heuristic, not real-time routing or live traffic.

## Security decisions

- The service-role client is isolated in `lib/supabase/admin.ts` and marked server-only.
- User-owned database operations always filter by authenticated user UUID.
- Browser roles have no direct grants on commerce tables; RLS is enabled.
- MCP bearer values are random and only SHA-256 hashes are stored.
- The bearer resolver is executable only by the service role; public clients never receive resolver access.
- Transactional order, cancellation, lifecycle and rate-limit RPCs are server-role-only.
- Restaurant descriptions are untrusted data and never enter the agent context.
- The evaluator token endpoint returns a fresh, isolated user token once, with no-store headers and IP-keyed rate limiting.
- External bearer tokens do not prove a person clicked yes; first-party Genie has a separate browser confirmation.

## Rate limits

Authenticated MCP and Genie requests use an atomic PostgreSQL fixed-window limiter. The public evaluation token endpoint has a separate IP-keyed provisioning limiter. The app fails closed if it cannot validate a database rate-limit decision.

## Reproducible evaluation

`npm run eval` runs 25–40 of the official sample intents against the live `/api/eval/token` and `/mcp` endpoints with a configured model. It provisions one isolated user per intent, does not expose place/cancel/track tools to the evaluator model, checks safety and intent-specific outcomes, and writes `reports/eval-results.json`. It records task success, constraint violations, agent tool calls, latency, tokens and estimated cost. Cost assumptions are configurable and belong in the report.

## Known limitations

- ETA is heuristic rather than live road routing.
- The lifecycle is polling-driven simulation, not a real delivery provider.
- External MCP bearer auth cannot prove human consent.
- A live end-to-end evaluation must be run against the deployed branch, and its unedited report included in the submission.
