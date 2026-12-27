# Twiggy Genie — Architecture

## Product rule

**The LLM interprets; deterministic code decides.** Genie and external MCP assistants can discover the catalog and request cart changes, but model-generated text cannot override saved user restrictions or authorize an order.

## Stack

- Next.js App Router and React
- Supabase Auth and PostgreSQL
- MCP Streamable HTTP with typed Zod tools
- OpenAI Chat Completions tool-calling agent (server-side API key)
- Shared deterministic order service used by MCP and first-party Genie

## System architecture diagram

```mermaid
flowchart LR
  Browser[Browser user] --> Next[Next.js App Router]
  Next --> Auth[Supabase Auth / SSR session]
  Next --> Genie[Genie API / SSE]
  Genie --> Model[OpenAI Chat Completions]
  Model --> Dispatcher[Allowlisted tool dispatcher]
  External[External MCP assistant] --> MCP[POST /mcp]
  MCP --> Bearer[Bearer token validation]
  Bearer --> Services[Shared catalog and order services]
  Dispatcher --> Services
  Services --> Contract[Deterministic order contract]
  Services --> Catalog[Catalog queries]
  Contract --> DB[(Supabase PostgreSQL)]
  Catalog --> DB
  Auth --> DB
```

The browser and external MCP clients enter through separate authenticated boundaries. Both Genie and MCP reuse server-side catalog/order services; only deterministic server/database logic can approve a cart or consume a fresh order confirmation.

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

## Data model

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : owns
  AUTH_USERS ||--o{ MCP_TOKENS : issues
  AUTH_USERS ||--o{ CARTS : owns
  RESTAURANTS ||--o{ DISHES : offers
  CARTS ||--o{ CART_ITEMS : contains
  DISHES ||--o{ CART_ITEMS : selected
  CARTS ||--o{ ORDER_CONFIRMATIONS : previews
  AUTH_USERS ||--o{ ORDER_CONFIRMATIONS : requests
  CARTS ||--o{ ORDERS : checked_out_as
  AUTH_USERS ||--o{ ORDERS : places
  ORDERS ||--o{ ORDER_ITEMS : snapshots
  DISHES ||--o{ ORDER_ITEMS : copied_from
  RESTAURANTS ||--o{ ORDER_ITEMS : attributed_to
```

| Entity | Purpose |
|---|---|
| `profiles` | User-owned city, diet, allergens, budget and delivery location, linked 1:1 to Supabase Auth. |
| `restaurants`, `dishes` | Seeded catalog; each dish belongs to one restaurant and carries price, diet/allergen metadata and preparation time. |
| `mcp_tokens` | User-owned expiring/revocable MCP credentials; only SHA-256 hashes are persisted. |
| `carts`, `cart_items` | One active cart per user, versioned to invalidate stale previews. |
| `order_confirmations` | Short-lived, one-use confirmation bound to the user, cart version, total, rules hash and ETA; supports a separate high-value acknowledgement. |
| `orders`, `order_items` | Placed order and immutable item/price/food metadata snapshots used for tracking and cancellation. |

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

The migration adds `advance_order_status(user_id, order_id)`, which is callable only by the service role and always scopes by owner. On each `track_order` read, one deterministic state transition occurs: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Cancelled and delivered states are terminal. This is a polling-driven hackathon simulator, not a background worker or real courier integration.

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

## Design trade-offs

- **Deterministic policy over model authority:** the LLM is useful for natural-language interpretation and tool selection, but it is not trusted to enforce food-safety constraints or authorize purchases. The shared TypeScript contract and PostgreSQL transaction checks add some implementation complexity in exchange for a clear security boundary.
- **Shared services for web chat and MCP:** both interfaces call the same catalog/order services, reducing policy drift. Authentication remains interface-specific (Supabase session for the browser; hashed bearer token for MCP).
- **OpenAI Chat Completions tool calling:** the Genie route makes server-side requests and streams progress to the browser with SSE. This keeps the API key off the client and makes tool activity visible, but ties the current agent adapter to the Chat Completions tool-calling contract.
- **Polling-driven order simulator:** deterministic status transitions make demonstrations and tests repeatable without a background worker or courier integration. It is not a real delivery-status feed.
- **Heuristic ETA:** straight-line distance plus a fixed assumed speed avoids a routing-service dependency, but does not account for live roads or traffic.
- **Prompt-injection reduction:** restaurant descriptions are omitted from model-facing outputs. This deliberately sacrifices some descriptive richness to reduce the amount of untrusted catalog text placed in the model context.
- **Bearer MCP authentication:** simple to integrate with MCP Inspector and external assistants, but it is not OAuth/Dynamic Client Registration and a bearer token cannot prove that a human clicked a consent button.

## Known limitations

- ETA is heuristic rather than live road routing.
- The lifecycle is polling-driven simulation, not a real delivery provider.
- External MCP bearer auth cannot prove human consent.
- A live end-to-end evaluation must be run against the deployed branch, and its unedited report included in the submission.
