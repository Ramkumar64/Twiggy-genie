# Twiggy Genie — 20-Minute Engineering Walkthrough

## Opening thesis

**The LLM interprets; deterministic code decides.**

Twiggy Genie lets a user order food from an external MCP-capable assistant or Genie in the browser. The model can discover restaurants, inspect dishes and request cart changes. It cannot override the saved profile, silently bypass safety checks or place an order from chat text alone.

## 1. System architecture (2 minutes)

- Next.js App Router and React.
- Supabase Auth and Postgres for profiles, catalog, carts, confirmations and orders.
- Remote Streamable HTTP MCP at `/mcp` (compatibility alias: `/api/mcp`).
- Eight tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- First-party Genie uses the same deterministic order services as MCP.
- Official data: 120 restaurants, 3,000 dishes, 40 sample intents across six cities.

## 2. Why the confirmation ID lives in code (3 minutes)

A model's claim that a customer said “yes” is untrusted text. A fresh confirmation UUID is created server-side by preview and tied to:

- authenticated user and active cart,
- cart version and total,
- persisted cart rules and saved profile,
- delivery address/coordinates and computed ETA,
- ten-minute expiry and single-use state.

Final placement locks the confirmation, cart and profile inside PostgreSQL. The transaction rechecks the snapshots, total, restaurant availability and safety rules, writes order snapshots, then consumes the ID in the same transaction. A replay or a change after preview fails. Orders above ₹2,000 need a separate acknowledgement tied to the exact same preview state.

## 3. How Genie decides ask versus act (3 minutes)

- Saved city is the default; it asks when an essential choice is ambiguous.
- The model discovers current facts through tools instead of inventing IDs, prices or allergens.
- A successful add triggers a full cart refresh and order preview.
- The browser shows the live cart, tool trace and the entire preview.
- A distinct user action is required for high-value acknowledgement and another for final placement.
- The model never receives a `place_order` tool.

The goal is to keep the model useful for interpreting language while the application owns every consequential decision.

## 4. Guardrails and prompt injection (3 minutes)

- Saved diet is a hard constraint; requested diet cannot relax it.
- Saved and requested allergens are unioned.
- Budget, quantity, open status and ETA are checked in deterministic code.
- Unknown diet/allergen metadata fails closed.
- A second independent checker reads raw cart rows.
- Restaurant descriptions are deliberately excluded from model-facing and MCP-facing catalog queries because they contain prompt-injection examples.
- MCP bearer auth maps to one user; every cart/order operation receives that user ID.
- Internal RPCs use restricted grants; service-role access remains server-only.

## 5. Live MCP demonstration (3 minutes)

Use MCP Inspector with:
- URL `https://YOUR_DEPLOYMENT_HOST/mcp`.
- Authorization header `Bearer <token>`.
- For the hackathon's evaluator contract, obtain a fresh isolated test token using `POST /api/eval/token`.

Demonstrate restaurant search with city/cuisine/veg/price/rating/ETA filters, menu metadata, add, view cart, preview and a blocked allergen/budget request. Show that placement is impossible without a valid unexpired confirmation. Do not expose a real bearer token on the recording.

## 6. Evaluation and one failure (3 minutes)

Run `npm run eval` with `TWIGGY_BASE_URL`, `OPENAI_API_KEY` and the official `intents.json`. The evaluator provisions fresh users and runs up to all 40 intents through live MCP tools. It reports task success, constraint violations, agent tool calls, latency, token usage and estimated cost in `reports/eval-results.json`.

Before the walkthrough, select one actual failed intent from the generated report, show its tool trace and explain the code/test change that fixed it. Never invent a failure or fabricate a score: use the unedited generated report.

## 7. Trade-offs and remaining limitations (3 minutes)

- ETA is a transparent distance/speed heuristic, not live traffic.
- Order lifecycle is a deterministic polling-driven simulator, not a courier integration.
- External MCP bearer auth cannot cryptographically prove a human approved a purchase; Genie provides a separate first-party confirmation button.
- The live hidden-test and 20-parallel-placement results must be shown only after actually running them.

## Likely judge questions

**Why not let the model place an order when it says the user confirmed?**  
Because text from a model is not purchase authority. The server creates a short-lived, one-use confirmation bound to the exact reviewed cart and the database transaction verifies it.

**Can a tool request remove a saved allergen?**  
No. Saved and requested allergens are unioned and checked against dish metadata at add, preview and placement.

**What prevents prompt injection in restaurant text?**  
Untrusted descriptions are excluded from the model/MCP surface. Typed schemas and deterministic policy checks remain the final authority.

**What happens if the cart changes after preview?**  
The cart version changes. The order transaction compares the version and snapshot, rejecting the stale confirmation.

**Can two simultaneous requests consume the same confirmation?**  
The transaction locks the confirmation and marks it used atomically with order creation. Verify with the 20-request isolated race test before claiming a measured pass.

**Is ETA live?**  
No. State the heuristic honestly.

## Submission evidence to have open

- Public GitHub repository and latest merged commit.
- Green CI run for the submitted commit.
- Public live link and successful health endpoint.
- MCP Inspector showing all eight tools.
- Unedited `reports/eval-results.json` for at least 25 intents, preferably 40.
- A real recorded example of the confirmation/guardrail behavior.
