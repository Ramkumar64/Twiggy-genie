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
- [x] Live MCP smoke runner covers all eight tools, cross-user track/cancel rejection, placement, full status lifecycle and cancellation using disposable evaluator accounts; live execution is still pending.
- [x] Evaluator fails closed on missing/malformed allergen metadata and empty-cart false passes; explicit safe refusals remain valid.
- [x] Authenticated home/Genie pages call `io()` before reading Supabase sessions to avoid Next.js prerender time errors.
- [x] Dashboard now edits city, diet, allergens and default budget; preference changes are server-validated and blocked while the active cart has items.
- [x] City changes clear the old delivery location; restaurant search rejects a city override that differs from the saved profile city.
- [x] Direct profile Data API updates are revoked in migration 014; delivery location/preferences now update through authenticated server actions.
- [x] README, ARCHITECTURE and walkthrough updated around the exact brief and judge questions.

## CI

<badge>Pass</badge> Latest verified feature-branch commit `e27b8d5fe52bd74ba045caba7ca09d04fd68bae8` passed GitHub Actions:
- `npm ci`
- `npm run lint`
- `npm test`
- `npm run build`

The preceding fully completed run also passed on commit `01565fe379626c6612ac355ac86a6a0ee7c9e0b7`. No live-evaluation score is claimed.

## Deployment verification and blocker

- [x] Latest available Vercel Preview deployment `dpl_E22WdDYTLk7JQ4H3KCJuVh8Q9zwW` is READY at [Preview URL](https://twiggy-food-agent-p58wdijsh-ramkumar64s-projects.vercel.app).
- [x] `GET /api/health` on that Preview returns `status: ok`, `database: connected`.
- [ ] **Apply migration 014 only after PR #2 is merged/deployed.** The current `main` branch delivery-location action still updates `profiles` using the authenticated Data API; migration 014 revokes direct profile updates and would break that old action if applied before the new server-side action reaches production.
- [x] Vercel SSO deployment protection disabled so judges/MCP clients can reach public deployment URLs.
- [x] Vercel Node version set to 24.x.
- [ ] **Replace the invalid `SUPABASE_SERVICE_ROLE_KEY` in Vercel Preview, Production and Development with the current server-side service-role/secret key from the connected Supabase project.** Vercel runtime logs on the latest available Preview have reported evaluator rate-limit RPC failures; an earlier runtime log also returned `Unregistered API key` from admin-client calls. The secret is present in Preview/Production/Development but its value is not visible to this audit, so verify it is the current key for this exact Supabase project. This can break evaluator token provisioning, MCP bearer resolution, database rate limiting and order operations. Never expose this key in browser code, source control or chat.
- [ ] Add `OPENAI_API_KEY` to Vercel Preview and Production as a server-only variable. It is absent from the current environment list.
- [ ] Redeploy the latest feature-branch commit after repairing the server key. Current READY Preview was built from commit `95ad367f14a0ae4127f3496b2aea6de34826b606`, older than source head `e27b8d5fe52bd74ba045caba7ca09d04fd68bae8`.
- [ ] Verify `POST /api/eval/token` returns HTTP 201 with a fresh token after key repair.
- [ ] Run `npm run smoke:mcp` against the redeployed Preview and preserve evidence that all eight tools work.
- [ ] Run all 40 official intents (at least 25) and preserve the unedited `reports/eval-results.json`.
- [ ] Test the 20-parallel-placement replay race, cross-user identifiers, expired/modified confirmations, closed restaurants, allergen traps, budget limits and prompt injections against the live deployment.
- [ ] Add the production URL to the final submission only after the above checks pass.

**Deployment quota:** A recent deployment API attempt was rejected with HTTP 402, `api-deployments-free-per-day` (100 deployments/day). The latest READY Preview is still behind the current branch head. Start the next deployment from an authorized Vercel dashboard/CLI session when the quota permits; do not claim the latest branch is live yet.

## Honest limitations

- ETA is heuristic: straight-line distance × 1.25 at an assumed 20 km/h, plus preparation time; not live traffic routing.
- The order simulator is polling-driven; each track call advances one state, not a real courier integration.
- External bearer authentication cannot prove that a human personally approved an order. First-party Genie requires a separate confirmation button.
- The live smoke suite and 25–40-intent LLM evaluation have **not passed yet** because evaluator/admin RPC calls are failing on the current Preview and `OPENAI_API_KEY` is missing. No hidden-test result or eval success percentage is claimed.
- Supabase Auth leaked-password protection was previously found disabled; enable it in Auth password security settings.

## Security invariants

- Never expose Supabase service-role/secret keys, OpenAI API keys or MCP bearer tokens in client code, source control or model output.
- All user-owned queries are scoped to the authenticated user UUID.
- Restaurant descriptions/prompt injections are excluded from model-facing and MCP-facing catalog queries.
- Unknown allergen/diet metadata and closed/unknown restaurant availability fail closed.
- Preview is not purchase authority. A fresh, one-use confirmation is bound to the exact cart/profile/rules/ETA snapshot.
