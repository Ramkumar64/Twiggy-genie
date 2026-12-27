# Twiggy Genie — AI Usage Log

Last updated: 27 December 2026

This log distinguishes AI used to help develop the project from the AI model that runs inside the finished product.

## Development assistance

| Tool | Use in the development workflow | Human responsibility |
|---|---|---|
| OpenAI ChatGPT | Planning and architecture discussion; security/guardrail review; test and release checklists; production verification support; documentation and submission-readiness review. | The developer makes implementation decisions, reviews changes, runs tests and owns the final result. |
| GitHub Copilot | Coding assistance and code suggestions when used during implementation. | Suggestions are reviewed, adapted and tested by the developer before being retained. |
| Claude Code | Coding assistance and code-review/debugging support when used during implementation. | Suggestions are reviewed, adapted and tested by the developer before being retained. |

The developer remains responsible for the design, repository, integrations, tests and final submission. AI assistance is disclosed as assistance; it is not a claim that an AI system independently built, validated or submitted the project. Update the tool rows if any entry does not match the actual tools used on this project.

## AI used at runtime

- **Provider/API:** OpenAI Chat Completions API.
- **Default model:** `gpt-4o-mini`; can be overridden with server-side `OPENAI_MODEL`.
- **Credential handling:** `OPENAI_API_KEY` is a server-side environment variable in Vercel. It must not be included in the repository, browser bundle, screenshots or submission text.
- **Runtime role:** interpret natural-language food requests and choose from the allowlisted restaurant/menu/cart/preview tools.
- **Safety boundary:** deterministic TypeScript policy and PostgreSQL checks enforce dietary restrictions, allergens, budget, availability, ETA and confirmation freshness. The model is not given a `place_order` tool; a separate user confirmation step is required.
- **Evaluation:** `scripts/run-evals.mjs` uses the configured model against the official intent dataset and live MCP endpoint. Do not claim an evaluation score until a real run has produced the unedited `reports/eval-results.json`.

## Data and secret handling

The Genie route sends the submitted conversation and relevant tool results to the configured OpenAI model to generate responses and choose tools. Supabase service credentials and raw MCP bearer tokens are not intended to be sent to the model. Never add secrets to prompts, tracked files, screenshots or this log.
