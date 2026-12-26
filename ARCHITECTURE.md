# Twiggy Genie — Architecture

## Current foundation

- Web application: Next.js 16.5.3, App Router
- UI/runtime: React 19.3.1
- Database and authentication provider: Supabase PostgreSQL
- Supabase client: @supabase/supabase-js 2.121.0
- SSR integration: @supabase/ssr 0.12.7
- Validation: ESLint and Next.js production build

## Current request flow

Browser
  -> Next.js App Router
  -> Supabase browser/server client
  -> Supabase Data API
  -> PostgreSQL

Session refresh:
Next.js proxy.ts
  -> lib/supabase/proxy.ts
  -> Supabase auth claims refresh
  -> response cookies

Health check:
GET /api/health
  -> server Supabase client
  -> RPC public.health_check()
  -> PostgreSQL
  -> JSON status

## Security decisions

- Browser and server clients are separate.
- Only the Supabase publishable key is used by these clients.
- No service-role key is used in browser code.
- `.env.local` is excluded from Git.
- `.env.example` contains placeholders only.
- Row Level Security is enabled by default for new public tables in Supabase project settings.
- Catalog and profile tables have RLS enabled. Profiles are restricted to the authenticated owner.

## Decisions and alternatives

- Chosen: Supabase PostgreSQL and Data API.
- Rejected: building a separate database server for this hackathon.
- Chosen: Supabase SSR cookie integration.
- Rejected: storing authentication tokens in browser local storage manually.
- Chosen: Next.js 16 proxy.ts convention.
- Rejected: legacy middleware.ts naming.

## Known gaps

- Catalog and profile schema and dataset are present. Carts and orders are not implemented yet.
- No application authorization policies yet.
- The health endpoint proves connectivity only; it does not prove all application dependencies are ready.
- ETA calculation, ordering transactions and confirmation IDs are not implemented yet.

## B0 deployment decision

- Chosen: GitHub main branch connected directly to Vercel.
- Rejected: deploying from a separate temporary repository.
- Production health check passed against Supabase PostgreSQL.
- Remaining limitation: database connectivity does not prove schema, RLS, authentication or ordering readiness.


## B1 — Catalog
- Added public.restaurants and public.dishes with primary keys, foreign key, validation constraints and query indexes.
- RLS is enabled on both tables; no client-facing catalog policies or grants were added.
- Seed data is generated deterministically from the official JSON dataset.
- Restaurant descriptions are untrusted data and must not enter model prompts or MCP outputs.

## B2 — Authentication and profiles

- Supabase Auth manages email/password identity and email confirmation.
- `public.profiles.id` references `auth.users.id` with cascading deletion.
- A database trigger creates a profile when a new auth user is inserted.
- Profile fields include display name, city, optional diet, allergens and optional budget.
- RLS policies restrict profile select, insert and update to `auth.uid() = id`.
- Browser and server authentication use the Supabase SSR cookie integration.
- Protected dashboard verifies the authenticated user server-side before reading the matching profile.
- Email confirmation uses the PKCE callback route `/auth/confirm`.
- No service-role key is exposed to the browser.
- MCP bearer-token authentication has not yet been implemented.

### Next.js 16 rendering decision

- Cache Components remains enabled.
- Authenticated routes use `export const instant = false` to allow request-time session access.
- Dashboard request-time work is placed behind React Suspense and `io()`.
- This preserves server-side authentication while supporting partial prerendering.

## B2 — MCP authentication architecture

- MCP credentials use the `tg_live_` prefix and 256 bits of cryptographically secure randomness.
- Only SHA-256 token hashes are stored in `public.mcp_tokens`.
- Token creation uses the authenticated Supabase session and a security-definer database function.
- Listing and revocation are scoped to the authenticated user's UUID.
- MCP requests are authenticated by hashing the bearer token and resolving it through `resolve_mcp_token`.
- The resolver checks revocation and expiry and returns the associated user UUID and expiry.
- The MCP endpoint passes verified authentication context to the MCP handler.
- The initial `health` tool confirms authenticated transport connectivity without exposing user data.
- Remaining hardening: rate limiting, automated auth tests and live transport verification.

### B2 Production Verification

The deployed MCP endpoint successfully validates bearer tokens and supports initialization, tool discovery, and execution of the authenticated `health` tool. Missing and invalid credentials return HTTP 401. The health tool returns the expected success message. Other business tools and rate limiting remain future work.
