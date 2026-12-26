# Twiggy Genie — Submission Status

Last reviewed: 27 December 2026

## Verified repository and foundation

- [x] Public GitHub repository, created after the brief unlocked.
- [x] Official dataset preserved: 120 restaurants, 3,000 dishes and 40 intents.
- [x] Existing Auth/profile/catalog implementation and user-scoped cart/order model.
- [x] Main-branch baseline previously passed CI, including all 56 original tests and production build.
- [x] Commerce migrations 1–13 are applied to the connected Supabase project.
- [x] Migration grants verified: anonymous/authenticated clients cannot execute the MCP token resolver, evaluation rate limiter or order lifecycle RPC; service_role can.
- [x] The order status lifecycle is deterministic and advances one state per authenticated track call.

## Round 2 contract additions — feature branch

Current branch: `feat/contract-compliance-and-evals`. These changes are not merged to `main`.

- [x] Remote MCP path `/mcp`, with `/api/mcp` compatibility alias.
- [x] Exactly eight required MCP tools, including `view_cart`.
- [x] Restaurant search filters for cuisine, veg, price, rating, availability and estimated delivery ETA.
- [x] MCP token verification uses a server-only Supabase client and restricted resolver grants.
- [x] Official evaluator endpoint `POST /api/eval/token` provisions an isolated profile and a one-time bearer token.
- [x] Database-backed IP rate limiting for evaluator-token provisioning.
- [x] Read-only cart inspection and responsive live-cart panel in Genie.
- [x] Genie refreshes and previews the whole cart after successful additions when the model has not already previewed.
- [x] Genie does not expose `place_order` as a model tool; a separate UI action is needed.
- [x] End-to-end runner for 25–40 official intents, recording success, constraint violations, tool calls, latency, token use and estimated cost.
- [x] Live MCP smoke runner covers all eight tools, owner isolation, placement, full status lifecycle and cancellation using disposable evaluator accounts.
- [x] Evaluator now fails closed if cart allergen metadata is missing or malformed.
- [x] Authenticated home/Genie pages call `io()` before reading Supabase sessions to avoid Next.js prerender time errors.
- [x] README, ARCHITECTURE and walkthrough updated around the exact brief and judge questions.

## CI

<badge>Pass</badge> Latest branch commit `ffe174370df970869a2091c47a046b7f1737cbb4` passed GitHub Actions:
- `npm ci`
- `npm run lint`
- `npm test`
- `npm run build`

The preceding fully completed run also passed on commit `01565fe379626c6612ac355ac86a6a0ee7c9e0b7`. No live-evaluation score is claimed.

## Deployment verification and blocker

- [x] Vercel Preview deployment `dpl_CsKtnmxNznxDruPwhWUjMdx8gghS` is READY at [Preview URL](https://twiggy-food-agent-b4asm0x1b-ramkumar64s-projects.vercel.app).
- [x] `GET /api/health` returns HTTP 200 and database connected.
- [x] Vercel SSO deployment protection disabled so judges/MCP clients can reach public deployment URLs.
- [x] Vercel Node version set to 24.x.
- [ ] **Replace the invalid `SUPABASE_SERVICE_ROLE_KEY` in Vercel Preview, Production and Development with the current server-side service-role/secret key from the connected Supabase project.** Vercel runtime logs currently report `Unregistered API key` from admin-client calls. This breaks evaluator token provisioning, MCP bearer resolution, database rate limiting and order operations. Never expose this key in browser code, source control or chat.
- [ ] Add `OPENAI_API_KEY` to Vercel Preview and Production as a server-only variable. It is absent at the last environment check.
- [ ] Redeploy the latest feature-branch commit after fixing the server key. Current READY Preview was built from commit `7afcc66981b600ef3a20ff1d1ab4afb3f7ce9780`, older than current source head `ffe174370df970869a2091c47a046b7f1737cbb4`.
- [ ] Verify `POST /api/eval/token` returns HTTP 201 with a fresh token after key repair.
- [ ] Run `npm run smoke:mcp` against the redeployed Preview and preserve evidence that all eight tools work.
- [ ] Run all 40 official intents (at least 25) and preserve the unedited `reports/eval-results.json`.
- [ ] Test the 20-parallel-placement replay race, cross-user identifiers, expired/modified confirmations, closed restaurants, allergen traps, budget limits and prompt injections against the live deployment.
- [ ] Add the production URL to the final submission only after the above checks pass.

**Deployment quota:** Vercel's deployment API rejected another deploy with HTTP 402, `api-deployments-free-per-day` (100 deployments/day). The mapped CLI fallback is logged out in the isolated runner, so the next deployment must be started from an authorized Vercel dashboard/CLI session after the quota is available. Do not claim the latest branch is deployed yet.

## Honest limitations

- ETA is heuristic: straight-line distance × 1.25 at an assumed 20 km/h, plus preparation time; not live traffic routing.
- The order simulator is polling-driven; each track call advances one state, not a real courier integration.
- External bearer authentication cannot prove that a human personally approved an order. First-party Genie requires a separate confirmation button.
- The live smoke suite and 25–40-intent LLM evaluation have **not passed yet** because the Vercel server-role key is invalid. No hidden-test result or eval success percentage is claimed.
- Supabase Auth leaked-password protection was previously found disabled; enable it in Auth password security settings.

## Security invariants

- Never expose Supabase service-role/secret keys, OpenAI API keys or MCP bearer tokens in client code, source control or model output.
- All user-owned queries are scoped to the authenticated user UUID.
- Restaurant descriptions/prompt injections are excluded from model-facing and MCP-facing catalog queries.
- Unknown allergen/diet metadata and closed/unknown restaurant availability fail closed.
- Preview is not purchase authority. A fresh, one-use confirmation is bound to the exact cart/profile/rules/ETA snapshot.
