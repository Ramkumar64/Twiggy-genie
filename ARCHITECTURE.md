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
- Business tables and policies have not yet been created.

## Decisions and alternatives

- Chosen: Supabase PostgreSQL and Data API.
- Rejected: building a separate database server for this hackathon.
- Chosen: Supabase SSR cookie integration.
- Rejected: storing authentication tokens in browser local storage manually.
- Chosen: Next.js 16 proxy.ts convention.
- Rejected: legacy middleware.ts naming.

## Known gaps

- No schema, dataset, user profiles, carts or orders yet.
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
