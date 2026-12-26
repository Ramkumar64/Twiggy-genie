# Twiggy Genie — Project Status

## Current milestone: B2 — Authentication

- [x] Next.js 16.5.3 application created
- [x] Supabase project created
- [x] GitHub repository created and connected to Supabase
- [x] Supabase JS and SSR packages installed
- [x] Browser and server Supabase clients created
- [x] Next.js 16 proxy session refresh entry point created
- [x] Local environment variables configured
- [x] `.env.local` ignored by Git
- [x] PostgreSQL health-check function created
- [x] `/api/health` returns `ok / connected` locally
- [x] ESLint and production build passed

## Not yet complete

- [ ] First project milestone pushed to GitHub
- [ ] Vercel deployment
- [ ] Production health check
- [ ] B1 schema, dataset import and count verification
- [x] B2 signup, email confirmation, login, profile and session protection
- [ ] B2 secure MCP token authentication
- [ ] B3 policy engine and tests
- [ ] B4 commerce, search, ETA and cart
- [ ] B5 order lifecycle and atomic confirmation
- [ ] B6 all eight MCP tools tested
- [ ] B7 Genie agent and confirmation gate
- [ ] B8 evaluation and independent safety checker

## Known limitations

- No application schema or dataset has been imported yet.
- Signup, email confirmation, login and protected dashboard are implemented and tested.
- The health endpoint verifies database connectivity, not application readiness.
- Deployment and production health are not yet verified.

## B0 completion — 24 December 2026

- [x] GitHub repository pushed and connected to Vercel.
- [x] Production deployment from commit 54467bd is Ready.
- [x] Project-scoped Supabase URL and publishable key configured.
- [x] Live production /api/health verified: status ok, database connected.
- [x] Production deployment verified.


## B1 — Catalog schema and seed (2026-12-24)
- Created restaurants and dishes tables with constraints, indexes and RLS enabled.
- Seeded the official dataset: 120 restaurants and 3,000 dishes.
- Verified: zero orphan dishes and zero duplicate IDs.
- Preserved original restaurant and dish IDs.
- Restaurant descriptions contain untrusted prompt-injection text; never expose them to the LLM or MCP clients.
- Next: B2 authentication, profiles and secure MCP authentication.

## B2 — Authentication and profiles (2026-12-24)

- Created profiles table linked one-to-one with Supabase auth.users.
- Added signup metadata handling and automatic profile creation trigger.
- Added own-profile select, insert and update RLS policies.
- Added email confirmation callback using the PKCE authorization code flow.
- Implemented signup, login and logout server actions.
- Implemented protected dashboard with server-side user verification.
- Verified email confirmation, profile creation, login, dashboard refresh, session persistence and logout protection.
- Next.js 16 Cache Components compatibility: authenticated routes use `instant = false`; dashboard request-time work is isolated behind Suspense and `io()`.
- Remaining B2 work: secure MCP token generation, hashing, storage and authentication.

## B2 — MCP authentication implementation

- [x] Created MCP token storage with SHA-256 hashes; plaintext tokens are returned only once.
- [x] Added authenticated token creation with a maximum 90-day expiry.
- [x] Added user-scoped token listing and revocation.
- [x] Added token resolution that rejects expired and revoked credentials.
- [x] Added bearer authentication to the MCP endpoint.
- [x] Registered the first authenticated MCP tool: `health`.
- [x] Production build and lint pass locally.
- [ ] Deploy and verify the live MCP endpoint.
- [ ] Verify missing, invalid, revoked and expired token rejection.
- [ ] Verify successful MCP Inspector connection and `health` invocation.
- [ ] Add rate limiting and automated authentication tests.

### B2 Live Verification Update (2026-12-26)

- Production MCP endpoint: `https://twiggy-food-agent.vercel.app/api/mcp`.
- Missing bearer token rejected with HTTP 401.
- Invalid bearer token rejected with HTTP 401.
- Valid bearer token accepted; MCP initialize returned HTTP 200.
- `tools/list` returned HTTP 200 and advertised the `health` tool.
- `tools/call` executed `health` successfully and returned the expected healthy message.
- Remaining MCP tools, rate limiting, and automated auth tests are still pending.
