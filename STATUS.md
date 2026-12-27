# Twiggy Genie — Submission Status

Last reviewed: 27 December 2026

## Verified repository and foundation

- [x] Public GitHub repository.
- [x] Official dataset preserved: 120 restaurants, 3,000 dishes and 40 intents across six cities.
- [x] Auth/profile/catalog implementation and user-scoped cart/order model.
- [x] Commerce migrations 1–13 applied to the connected Supabase project.
- [x] Deterministic order lifecycle simulator and restricted server-only RPC grants.

## Round 2 implementation — feature branch

Current branch: `feat/contract-compliance-and-evals`. These changes are not merged to `main`.

- [x] Remote Streamable HTTP MCP at `/mcp`, with `/api/mcp` compatibility alias.
- [x] Exactly eight required MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- [x] Search filters for cuisine, vegetarian dishes, maximum price, rating, open status and ETA.
- [x] Server-only bearer token resolver and hashed MCP token storage.
- [x] Official `POST /api/eval/token` endpoint for isolated evaluator users and one-time bearer tokens.
- [x] Database-backed evaluator-token provisioning rate limit.
- [x] Saved city/diet/allergen/budget controls; active-cart preference edit guard.
- [x] Live Genie cart, tool trace, automatic refresh and preview after successful additions.
- [x] Model cannot place orders; separate customer action is required, with an additional high-value acknowledgement above ₹2,000.
- [x] Shared deterministic order contract and independent raw-cart checker.
- [x] Owner-scoped tracking/cancellation, deterministic polling-driven order lifecycle and cross-user isolation tests.
- [x] Catalog descriptions excluded from model-facing results to prevent prompt-injection instructions from entering the agent context.
- [x] Smoke runner covers all eight MCP tools, placement, lifecycle and owner isolation.
- [x] Official intent runner covers 25–40 intents and records success, violations, tool calls, latency, tokens and estimated cost.
- [x] README, architecture, status and judge walkthrough updated.

## CI verification

Latest verified feature-branch commit: `6fbb894505b3b310ce9228df31733bb09f08c8e7`.

GitHub Actions run [52010846253](https://github.com/Ramkumar64/Twiggy-genie/actions/runs/52010846253) passed:
- `npm ci`
- `npm run lint`
- `npm test` — 68 tests passed
- `npm run build` — production build passed

## Preview deployment verification

- [x] Exact commit `6fbb894505b3b310ce9228df31733bb09f08c8e7` deployed successfully as a public Preview.
- [x] Deployment `dpl_8VdcDiYGVfe8NTGuDr7ynwM4LQkh` is READY: [Open Twiggy Genie Preview](https://twiggy-food-agent-9guapk27q-ramkumar64s-projects.vercel.app).
- [x] Vercel build compiled successfully, TypeScript completed, and all application routes were generated.
- [x] `GET /api/health` returns `{"status":"ok","database":"connected"}`.
- [x] Public `/login` page was fetched successfully.
- [x] `NEXT_PUBLIC_SITE_URL` is configured in Vercel Production, Preview and Development.
- [ ] Production alias `https://twiggy-food-agent.vercel.app` still points to the older `main` branch. The feature branch has not been merged or promoted.

## Remaining live release blockers

- [ ] **Correct the Vercel `SUPABASE_SERVICE_ROLE_KEY`.** The variable exists in Vercel Preview, Production and Development, but previous runtime logs returned `Unregistered API key` from server-side admin-client calls. Replace it with the current server-only secret/service-role key for Supabase project `jbpvjgyxonynpzgpvusv`. Do not use the publishable/anon key. Never expose this key in browser code, source control or chat.
- [ ] **Add `OPENAI_API_KEY`** as a server-only Vercel variable for Preview and Production. It is absent from the current environment list and is required for Genie and the LLM evaluator.
- [ ] **Apply migration 014 after the updated branch is on Production.** It sets a safe default budget and revokes direct profile updates; updated server-side profile actions depend on it. Applying it before deployment would break the old `main` profile-write path.
- [ ] Verify `POST /api/eval/token` returns a fresh evaluator token.
- [ ] Run `npm run smoke:mcp` against the current Preview and preserve evidence for all eight tools, placement, cancellation, lifecycle and cross-user rejection.
- [ ] Run all 40 official intents (at least 25) with `npm run eval`; preserve the unedited `reports/eval-results.json`.
- [ ] Run live concurrency/replay and safety cases for modified/expired confirmations, cross-user identifiers, closed restaurants, allergens, budget limits and prompt injection.
- [ ] Promote the verified implementation to Production and submit the production URL only after live tests pass.

## Honest limitations

- ETA is a heuristic: straight-line distance × 1.25 at an assumed 20 km/h, plus preparation time. It is not live traffic routing.
- Order lifecycle is a deterministic polling simulator, not a real courier integration.
- External bearer authentication cannot prove that a human personally approved an order. First-party Genie requires a separate confirmation action.
- The latest Preview build and database health check passed, but the evaluator-token POST, all-eight-tool authenticated smoke suite and 25–40-intent LLM evaluation have not yet passed. No hidden-test result or live evaluation score is claimed.
- Supabase Auth leaked-password protection was previously found disabled; enable it in Auth password security settings.

## Security invariants

- Never expose Supabase service-role/secret keys, OpenAI API keys or MCP bearer tokens in client code, source control or model output.
- User-owned operations must be scoped to the authenticated user UUID.
- Restaurant descriptions and prompt-injection text are excluded from model-facing and MCP-facing catalog output.
- Unknown allergen/diet metadata and closed/unknown restaurant availability fail closed.
- Preview is not purchase authority. A fresh one-use confirmation is bound to the exact user, cart, profile, rules, price and ETA snapshot.
