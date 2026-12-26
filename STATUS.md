# Twiggy Genie — Submission Status

Last reviewed: 27 December 2026

## Repository and verified baseline

- [x] GitHub repository is public and was created after the brief unlocked.
- [x] Main branch contains the completed commerce/auth/confirmation implementation.
- [x] The merged main-branch commit passed install, lint, 56 automated tests and production build in GitHub Actions.
- [x] The matching Vercel production deployment reached READY.
- [x] The existing Supabase catalog contains 120 restaurants and 3,000 dishes.
- [x] The first eleven commerce/security/concurrency migrations were applied and schema/RLS/function-grant checks were verified.
- [x] Saved profiles, per-user carts/orders, deterministic order rules and atomic confirmation are implemented.

## Contract-compliance branch

Current working branch: `feat/contract-compliance-and-evals`. These changes are **not yet merged or deployed**.

- [x] Added the required remote endpoint alias `/mcp` (with `/api/mcp` retained).
- [x] Replaced the non-contract MCP `health` tool with the required `view_cart` tool. The eight required tools are present in the branch.
- [x] Expanded restaurant discovery filters to cuisine, vegetarian dishes, max dish price, min rating, open status and estimated ETA.
- [x] Moved MCP bearer resolution from the public publishable client to the server-only Supabase service-role client.
- [x] Added `POST /api/eval/token` to create a fresh isolated test user, apply the requested profile, save synthetic test coordinates and return a one-time `tg_live_...` MCP bearer token.
- [x] Added an IP-keyed limiter for evaluation-token provisioning.
- [x] Added the missing ACCEPTED status and a polling-driven order lifecycle simulator.
- [x] Added a read-only cart view and a first-party Genie live cart panel.
- [x] Genie now refreshes the full cart and prepares a preview after a successful cart addition if the model did not already preview it.
- [x] Added a reproducible runner for the official 40 sample intents. It supports 25–40 intents, uses fresh evaluator users and live Streamable HTTP MCP calls, and writes a detailed JSON report.
- [x] Evaluation harness does not expose place/cancel/track tools to the model, so it cannot create or cancel customer orders.
- [x] Updated README, ARCHITECTURE and this status file for the contract changes.

## Still required before submission

- [ ] Run GitHub Actions on `feat/contract-compliance-and-evals`; fix every lint, test and build failure.
- [ ] Apply migration `20261227001200_add_eval_tokens_and_order_simulator.sql` to the connected Supabase project and verify resolver/simulator/evaluation-rate-limit grants. Migrations 1–11 are already applied; migration 12 is new on the feature branch.
- [ ] Ensure Vercel Production is publicly reachable by judges. The current production deployment redirects anonymous visitors and `/api/health` to Vercel SSO; the temporary deployment-specific bypass was revoked and did not resolve access.
- [ ] Add `OPENAI_API_KEY` as a server-only Vercel Production and Preview variable. It was absent when last checked. Never put it in source control or browser code.
- [ ] Deploy the feature branch to Vercel Preview and verify `/api/health` returns HTTP 200 with database connected.
- [ ] Verify the official evaluator endpoint returns a token and that the token initializes MCP at `/mcp`.
- [ ] Verify all eight tools in MCP Inspector with a fresh evaluator token.
- [ ] Run at least 25, preferably all 40, official intents end-to-end and preserve the generated `reports/eval-results.json`. Do not claim a success rate before the runner completes.
- [ ] Check high-value, stale/expired/used confirmation, changed cart/profile/location, cross-user ID, closed restaurant, allergen and budget rejection scenarios against the live environment.
- [ ] Test 20 simultaneous placement requests using one valid confirmation in an isolated test user; exactly one should succeed. Do not use a normal customer account.
- [ ] Review and merge only after branch CI and migration/deployment verification pass.

## Honest limitations

- ETA is a heuristic: straight-line distance × 1.25 at an assumed 20 km/h, plus preparation time. It is not live traffic routing.
- The order simulator advances when `track_order` is called; it is a deterministic demo simulator, not an asynchronous courier integration.
- External MCP bearer authentication cannot establish cryptographic proof of a human's purchase consent. First-party Genie uses a distinct final confirmation button.
- The end-to-end evaluator and new branch have not yet been verified on the live deployed branch. No evaluation score or hidden-test result is claimed here.
- Supabase Auth leaked-password protection was previously found disabled; enable it in the Auth password security settings.

## Security invariants

- Never expose the Supabase service-role key, OpenAI API key or MCP bearer tokens in source control, browser code or model output.
- All user-owned data access is scoped to the authenticated user UUID.
- Restaurant descriptions and untrusted descriptive text never enter model prompts or MCP results.
- Unknown diet/allergen metadata and closed/unknown restaurant availability fail closed.
- A preview is not an order: final placement requires a fresh, single-use confirmation bound to the reviewed state.
