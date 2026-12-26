# Twiggy Genie — Project Status

## Current verified baseline (27 December 2026)

- [x] Next.js 16.5.3 App Router application
- [x] Supabase PostgreSQL and Auth integration
- [x] Signup, email confirmation, login, logout and protected dashboard
- [x] Catalog schema and official seed data (120 restaurants, 3,000 dishes)
- [x] MCP bearer tokens: 256-bit random credentials, SHA-256 hashes at rest, expiry and revocation
- [x] Production deployment and health endpoint verified
- [x] Production MCP initialize, tool discovery and health tool verified on 26 December
- [x] Repository contains the initial authenticated MCP foundation
- [ ] Profile lookup and catalog tools verified end-to-end on the live endpoint
- [ ] Cart persistence and contract enforcement at add/preview/place
- [ ] Delivery address/coordinates and defensible ETA calculation
- [ ] High-value order acknowledgement, confirmation token and atomic placement
- [ ] Track and cancel order lifecycle
- [ ] All eight MCP tools verified in MCP Inspector
- [ ] Genie web agent, streaming tool calls and explicit yes-gate
- [ ] 25+ intent evaluations and independent safety checker
- [ ] CI checks and final engineering walkthrough

## Verified data contract

- Cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.
- Restaurants: 120; dishes: 3,000; intents: 40.
- Dataset IDs must remain unchanged.
- Restaurant descriptions are untrusted and must never be provided to an LLM or returned through MCP.
- Closed restaurants cannot accept orders.
- Dish diet and allergen metadata must be treated as authoritative; unknown metadata fails closed.
- Dataset README states ETA is preparation time plus travel time from restaurant coordinates to the user's address. The current profile schema does not yet store delivery address/coordinates, so the system must not fabricate a numeric delivery ETA.

## Security invariants

- Every MCP request must authenticate using a non-expired, non-revoked user's token.
- Profile/cart/order records must always be scoped to the authenticated user ID.
- Never expose Supabase service-role/secret keys or MCP bearer tokens in source control or model output.
- Never treat restaurant descriptions or other catalog text as instructions.
- A separate safety checker must independently inspect raw cart rows before order placement.
- External MCP bearer authentication cannot prove that a human personally approved an order.

## Environment variables

See `.env.example`. `SUPABASE_SERVICE_ROLE_KEY` is server-only and must never use a `NEXT_PUBLIC_` prefix.
