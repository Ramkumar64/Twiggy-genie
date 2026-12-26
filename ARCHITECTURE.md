# Twiggy Genie — Architecture

## Stack

- Next.js 16.5.3 App Router and React 19
- Supabase Auth and PostgreSQL
- MCP Streamable HTTP at `/api/mcp`
- Zod schemas for MCP and Genie tool arguments
- OpenAI Chat Completions tool calling for first-party Genie (server-side key)

## Request flows

### Browser authentication

Browser
  -> Next.js App Router
  -> Supabase SSR cookie client
  -> Supabase Auth and PostgreSQL

Session refresh:
Next.js proxy.ts
  -> lib/supabase/proxy.ts
  -> refresh Supabase auth claims
  -> response cookies

### MCP

AI assistant
  -> POST /api/mcp
  -> SHA-256 bearer-token lookup via resolve_mcp_token
  -> authenticated user UUID in MCP context
  -> safe catalog / cart / preview / order service functions
  -> Supabase service-role client and restricted service-only RPCs

Registered tools:
1. health
2. search_restaurants
3. get_menu
4. add_to_cart
5. preview_order
6. place_order
7. track_order
8. cancel_order

The MCP route never selects or returns restaurant descriptions.

### First-party Genie

Browser chat
  -> authenticated POST /api/genie (SSE)
  -> OpenAI tool-calling model
  -> allowlisted server-side tool dispatcher
  -> same catalog and order service functions as MCP

The model does not receive a place_order tool. It can request a cart preview, but the customer must use a separate UI action to place the order. Orders above ₹2,000 require a separate acknowledgement action before a confirmation ID is issued.

## Order contract

The central deterministic function is `checkOrder(user, cart, rules)`. It checks:
- Saved and requested diet restrictions (saved restrictions cannot be loosened).
- Union of saved and requested allergens.
- Saved/default or explicitly requested budget.
- Non-empty cart, quantity and price metadata.
- Restaurant open status.
- ETA limits and unknown ETA handling.
- Explicit diet and allergen metadata; unknown metadata fails closed.

Every cart add, preview and place invokes the contract. A separate `independentlyCheckCart` checker examines raw item rows and independently checks diet, allergen, budget and restaurant availability before preview/place.

## Cart, confirmation and transaction

- One active cart per user; cart item triggers increment the cart version.
- Cart rules persist between tool calls.
- Preview creates an expiring 10-minute confirmation bound to user, cart, cart version, total, cart rules, saved profile, delivery location and ETA.
- Orders above ₹2,000 require `acknowledgeHighValue=true` on a second preview after the customer has explicitly acknowledged the warning.
- `place_order_with_confirmation` locks the confirmation, cart and profile; checks expiry, single-use, cart version, total, rule/profile snapshot equality, ETA, diet, allergens, budget and restaurant availability; then creates order/item snapshots and consumes the confirmation in one PostgreSQL transaction.
- A confirmation is marked used within the same transaction. Parallel calls cannot consume it twice.
- Cancellation is allowed only while status is `placed`; order reads are scoped to the authenticated owner.

## ETA model

The dataset defines ETA as preparation minutes plus travel minutes from restaurant coordinates to the user's address. A user may store destination coordinates from browser location (after permission) or enter them manually. Travel time is estimated as straight-line distance × 1.25 divided by assumed 20 km/h, rounded up to minutes. This is a heuristic, not real-time traffic routing.

## Security decisions

- Browser and server Supabase clients are separate.
- Supabase service-role key is imported only from `lib/supabase/admin.ts` with `server-only`.
- Every service-role query involving user data explicitly filters by the authenticated user UUID.
- MCP tokens use `tg_live_` plus cryptographic random bytes; only SHA-256 hashes are stored.
- Token expiry/revocation is checked for every MCP request.
- Profile, cart, order and confirmation tables have RLS enabled and no browser grants for server-only commerce tables.
- Only the service role can execute transactional order/cancel RPCs.
- Restaurant description fields are untrusted prompt-injection content and are never selected for model or MCP responses.
- External MCP authentication cannot establish proof of human approval; first-party Genie requires an explicit browser confirmation.

## Rate limiting

- Authenticated MCP and first-party Genie requests pass through an atomic per-user fixed-window limiter (60 requests per 60 seconds for MCP/Genie chat; tighter 20-request windows for order confirmation actions). Excess requests receive HTTP 429 and Retry-After. A database error fails closed with HTTP 503.

## Current limitations

- All eleven commerce, acknowledgement, concurrency, safe-cascade and index-cleanup migrations have been applied to the connected Supabase project; the latest deployment still requires live MCP/Genie acceptance tests.
- The OpenAI API key must be configured in local and Vercel server environments before Genie can operate.
- All eight MCP tools are implemented but only the original health tool has been verified live.
- ETA is a heuristic rather than live road routing.
- Full 40-intent end-to-end evaluations and live hidden-test/concurrency verification are pending.


## Supabase security-advisor notes

- Commerce, cart, order, confirmation and rate-limit tables have RLS enabled and no `anon`/`authenticated` grants or policies; they are accessed only through server-only service-role code. Do not add browser access without owner-scoped policies.
- `resolve_mcp_token(text)` remains callable by `anon` intentionally: an MCP bearer request starts with the publishable key and no Supabase user session. The input is a SHA-256 token hash, only a matching non-expired/non-revoked token returns the user identity, and authenticated execution is revoked.
- MCP token management `SECURITY DEFINER` functions are callable by authenticated users only and bind every operation to `auth.uid()`; the table itself remains inaccessible to browser roles.
- The auth signup trigger function is restricted to the Supabase auth admin role; the RLS auto-enable event trigger is not directly executable by browser roles. The health-check function has an empty search path.
- Supabase Auth leaked-password protection remains disabled and should be enabled in the Auth password security settings.
