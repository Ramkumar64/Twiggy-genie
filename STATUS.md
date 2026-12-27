# Twiggy Genie — Submission Status

Last verified: 27 December 2026 (Asia/Kolkata)

## Production release

- [x] GitHub repository is public: https://github.com/Ramkumar64/Twiggy-genie
- [x] Repository was created on 24 December 2026, after the 21 December 2026 unlock cutoff.
- [x] PR #2 was merged to `main`: https://github.com/Ramkumar64/Twiggy-genie/pull/2
- [x] Application-code release deployed from commit `21143e28fb448430f2393f4597b126351302cac6`; subsequent submission-status and README commits are documentation-only and do not change runtime code.
- [x] Production deployment for the current application-code release was verified READY: `dpl_GmUq8CpmUHeE8bUmXTYmKZP5yNUx` (commit `21143e28fb448430f2393f4597b126351302cac6`). Later commits only update Markdown documentation.
- [x] Canonical production URL is assigned: https://twiggy-food-agent.vercel.app
- [x] `/login` returns HTTP 200 and renders the signup/sign-in page.
- [x] `/api/health` returns HTTP 200 with `{"status":"ok","database":"connected"}`.
- [x] No function error logs were returned for the new deployment in the inspected 10-minute window. This is not a substitute for an authenticated feature test.

## OpenAI / Genie integration

- [x] The Genie server route uses `OPENAI_API_KEY` only on the server and calls the OpenAI Chat Completions API.
- [x] Default model is `gpt-4o-mini`, configurable using `OPENAI_MODEL`.
- [x] The model is only offered discovery/menu/cart/preview tools; it is not given a model-callable `place_order` tool.
- [x] Vercel environment metadata contains `OPENAI_API_KEY` as a Secret for Production and Preview.
- [x] A fresh Production deployment was triggered after that environment entry was added and is now READY.
- [ ] A real signed-in browser conversation with Genie has not yet been independently exercised in this verification session. The Vercel secret value is hidden, so its correctness cannot be confirmed by reading it back.
- [ ] The official 25–40 intent LLM evaluation has not yet been run after adding the key. No task-success score or evaluation report is claimed. Preserve the unedited `reports/eval-results.json` once the evaluation is run.
- [ ] The official 25–40 intent LLM evaluation has not yet been run after adding the key. No task-success score or evaluation report is claimed. Preserve the unedited `reports/eval-results.json` once the evaluation is run. The developer's incognito confirmation is recorded separately and is not treated as an evaluation result.

## MCP and commerce verification

- [x] Production Streamable HTTP MCP smoke test passed after the final database migration and before the OpenAI-key-only redeployment.
- [x] All eight required MCP tools were discovered and exercised: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- [x] A synthetic order was placed and progressed through ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
- [x] A second synthetic user was denied access to the first user's order; the second user's own synthetic order was cancelled.
- [x] Evaluator-token provisioning and MCP bearer authentication passed on Production.
- [x] Smoke tests use disposable synthetic users/orders only; they do not charge a payment method or contact a restaurant or courier.
- [ ] Re-run the MCP smoke test against the latest deployment if a fresh post-redeployment artifact is required by the judging checklist.

## Supabase database release

- [x] Required catalog, profile, MCP-token and commerce schema migrations are applied to Production.
- [x] Migration `20261227120101_require_default_food_budget` is applied and its filename is aligned in the repository.
- [x] Existing profiles have a non-null default budget; verified null-budget count was 0.
- [x] `save_food_preferences` and `save_delivery_location` are executable only by `service_role`; anonymous/authenticated browser roles cannot execute them.
- [x] Direct profile UPDATE privileges are revoked from public/anon/authenticated roles; updates use authenticated server actions and restricted RPCs.

## Automated verification

- [x] `npm ci` completed with zero reported package vulnerabilities.
- [x] `npm test`: 68 tests passed on the verified application-code commit.
- [x] `npm run lint`: passed.
- [x] `npm run build`: passed locally with build-only Supabase placeholders; Vercel Production build and the fresh environment-variable redeployment completed successfully.
- [x] GitHub Actions CI passed for the application-code release commit `21143e28fb448430f2393f4597b126351302cac6` (run `52111438014`): https://github.com/Ramkumar64/Twiggy-genie/actions/runs/52111438014. Follow-up README/STATUS-only commits also trigger CI.

## Submission checklist

- [x] Public repository link is available.
- [x] Live production link is deployed and health-checked.
- [x] README includes setup, environment variables, judge signup guidance, feature status and AI usage disclosure link.
- [x] Architecture document includes system/data diagrams, key entities and trade-offs.
- [x] Incognito/private-window access confirmed by the developer: the live app opens and works in an incognito session. This is developer-reported confirmation; no separate automated browser artifact is stored in this repository.
- [ ] Run and preserve the official 25–40 intent LLM evaluation report.
- [ ] Inspect the complete Git history for accidental secrets. The repository ignores local `.env*` files, but that alone does not prove no secret was committed in the past.
- [ ] Enable Supabase Auth leaked-password protection if it remains disabled in the project's Auth password-security settings.

## Known limitations

- ETA is a heuristic based on straight-line distance and assumed speed, not live traffic routing.
- Order lifecycle is a deterministic polling simulator, not a courier integration.
- External MCP bearer authentication cannot cryptographically prove a human personally approved an order. First-party Genie has a separate browser confirmation step.
- The official LLM evaluation has not yet been run; do not claim an AI evaluation score until the generated report is available.

## Security invariants

- Never expose Supabase secret/service keys, OpenAI API keys or MCP bearer tokens in client code, source control or chat.
- All user-owned operations must be scoped to the authenticated user UUID.
- Restaurant descriptions are excluded from model-facing results to reduce catalog prompt injection.
- Unknown food-safety metadata fails closed.
- Preview is not purchase authority. Final placement requires a fresh, single-use confirmation bound to the exact user, cart, profile, rules, price, delivery location and ETA snapshot.
