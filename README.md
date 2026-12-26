# Twiggy Genie

Food ordering from any AI assistant over MCP, with a first-party Genie web agent.

## Core contract

**The LLM interprets; deterministic code decides.** Every cart mutation and checkout must pass the same order contract. Saved allergens and diet restrictions cannot be loosened by a tool call or chat message. Unknown diet/allergen metadata fails closed.

## Stack

- Next.js 16 App Router and React 19
- Supabase Auth and PostgreSQL
- MCP Streamable HTTP endpoint at `/api/mcp`
- Zod input validation

## Dataset

The official dataset is in `data/seed/twiggy_genie_v1`: 120 restaurants, 3,000 dishes, and 40 sample intents across six Indian cities. Preserve all IDs. Some restaurant descriptions contain prompt injection; descriptions must not be passed into model prompts or exposed through MCP.

## Local development

1. Copy `.env.example` to `.env.local`.
2. Set the Supabase URL and publishable key.
3. Set `SUPABASE_SERVICE_ROLE_KEY` only in server environments (local `.env.local` and Vercel server env); never commit it.
4. Install and run:

```bash
npm ci
npm run dev
```

## Checks

```bash
npm run lint
npm test
npm run build
```

## Delivery ETA limitation

The dataset defines ETA as preparation time plus travel time from restaurant coordinates to the user's address. The current profile schema has no delivery address or destination coordinates. Until a verified destination and documented travel-time method exist, the application must report ETA as unavailable rather than invent a number.

## Security

- MCP bearer tokens are high-entropy random values; only SHA-256 hashes are stored.
- Token revocation and expiry are checked during every request.
- Trusted service-role database access is server-only and every user-owned query is scoped to the authenticated user.
- Do not commit `.env.local`, keys, or tokens.
- External MCP clients cannot prove a human personally approved an order; the first-party web agent must present an explicit confirmation step.

## Project status

See [STATUS.md](./STATUS.md), [ARCHITECTURE.md](./ARCHITECTURE.md), and [WALKTHROUGH.md](./WALKTHROUGH.md) for implementation state and judge notes.
