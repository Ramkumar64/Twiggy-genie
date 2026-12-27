# Twiggy Genie — Submission Status

Last verified: 27 December 2026

## Production release

- [x] PR #2 merged to `main`: https://github.com/Ramkumar64/Twiggy-genie/pull/2
- [x] Production deployment is READY and serves the canonical URL: https://twiggy-food-agent.vercel.app
- [x] Current verified application commit: `7e08326e9817dadc0c50f8ccc0a7334e6045dcd4`
- [x] Vercel deployment `dpl_FdPsfXa3cQmHPHm8UGbnw2x1ApKW` is READY; the canonical production alias is assigned.
- [x] `/login` returns HTTP 200.
- [x] `/api/health` returns `{"status":"ok","database":"connected"}`.
- [x] The home route redirects signed-out visitors to `/login`; the streamed response contains the expected Next.js `NEXT_REDIRECT` marker.
- [x] Production Streamable HTTP MCP smoke passed after the final database migration.

## MCP and commerce verification

- [x] All eight MCP tools discovered and exercised: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- [x] A synthetic order was placed and progressed through ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
- [x] A second synthetic user was denied access to the first user's order.
- [x] The second synthetic user's own test order was cancelled.
- [x] Evaluator token provisioning and MCP bearer authentication passed on Production.
- [x] Smoke tests create disposable synthetic users/orders only; they do not charge a payment method or contact a restaurant/courier.

## Supabase database release

- [x] Migrations 001–013 and the restricted evaluator/read-access/profile-lock fixes are applied.
- [x] Migration `20261227120101_require_default_food_budget` is applied and its filename is aligned in the repository.
- [x] All existing profiles now have a non-null default budget; verified null budget count: 0.
- [x] `save_food_preferences` and `save_delivery_location` RPCs are callable only by `service_role`; anonymous and authenticated browser roles cannot execute them.
- [x] Direct profile UPDATE privileges are revoked from public/anon/authenticated roles. Preference and delivery-location changes go through authenticated server actions and restricted RPCs.
- [x] Server-side SELECT grants on profiles/restaurants/dishes are limited to `service_role`; catalog/profile data remains private from browser roles.

## Automated verification

- [x] `npm ci` completed with zero reported package vulnerabilities.
- [x] `npm test`: 68 tests passed.
- [x] `npm run lint`: passed.
- [x] `npm run build`: passed locally using build-only Supabase environment placeholders; the real Vercel Production build also completed successfully with the project's configured secrets.
- [x] Latest GitHub Actions run for the verified commit passed: https://github.com/Ramkumar64/Twiggy-genie/actions/runs/52105634349

## OpenAI integration — code ready, credential still required

- [x] Genie server route calls the OpenAI Chat Completions API using server-side `OPENAI_API_KEY`.
- [x] Default model is `gpt-4o-mini`, configurable through `OPENAI_MODEL`.
- [x] The model receives only safe discovery/menu/cart/preview tools; it is not given a model-callable `place_order` tool.
- [ ] Add a valid `OPENAI_API_KEY` to Vercel Production and Preview as a Sensitive environment variable.
- [ ] Redeploy after adding the key, verify a real Genie response and tool-call trace, then run the 25–40 intent LLM evaluation and preserve the unedited report.

No live LLM response or official-intent evaluation score is claimed until a valid OpenAI key is configured and those tests pass. Do not place API keys in source control, browser code or chat.

## Known limitations

- ETA is a heuristic based on straight-line distance and assumed speed, not live traffic routing.
- Order lifecycle is a deterministic polling simulator, not a courier integration.
- External MCP bearer authentication cannot cryptographically prove a human personally approved an order. The first-party Genie UI has a separate customer confirmation step.
- Supabase leaked-password protection was previously flagged as disabled and still needs to be enabled in Auth password-security settings.

## Security invariants

- Never expose Supabase secret/service keys, OpenAI API keys or MCP bearer tokens in client code, source control or model output.
- All user-owned operations must be scoped to the authenticated user UUID.
- Restaurant descriptions are excluded from model-facing results to keep catalog prompt-injection text out of the agent context.
- Unknown food-safety metadata fails closed.
- Preview is not purchase authority. Final placement requires a fresh, single-use confirmation bound to the exact user, cart, profile, rules, price, delivery location and ETA snapshot.
