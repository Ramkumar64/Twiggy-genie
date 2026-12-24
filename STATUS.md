# Twiggy Genie — Project Status

## Current milestone: B0 — Foundation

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
- [ ] B2 authentication and MCP token
- [ ] B3 policy engine and tests
- [ ] B4 commerce, search, ETA and cart
- [ ] B5 order lifecycle and atomic confirmation
- [ ] B6 all eight MCP tools tested
- [ ] B7 Genie agent and confirmation gate
- [ ] B8 evaluation and independent safety checker

## Known limitations

- No application schema or dataset has been imported yet.
- Authentication flows are not implemented yet.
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
