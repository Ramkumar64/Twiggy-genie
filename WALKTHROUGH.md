# Twiggy Genie — Engineering Walkthrough

## B0 foundation

### What exists
A Next.js App Router application connected to Supabase PostgreSQL through the Supabase Data API.

### Important files
- `lib/supabase/client.ts`: browser client.
- `lib/supabase/server.ts`: server client using Next.js cookies.
- `lib/supabase/proxy.ts`: refreshes Supabase auth claims and cookies.
- `proxy.ts`: Next.js 16 proxy entry point.
- `app/api/health/route.ts`: database connectivity endpoint.
- `.env.example`: safe environment-variable template.

### Decision
Use separate browser and server clients with cookie-based session handling.

### Alternative rejected
A single browser-only client would not provide the server-side session handling required for protected application routes.

### Known flaw
The current health check does not validate authentication, RLS policies, schema readiness or ordering functionality. Those require later milestones.

### Likely judge question
How do you know the backend is connected?

Answer: The local `/api/health` route invokes the PostgreSQL `health_check()` RPC through the server-side Supabase client and returns `ok / connected` only when the expected response is received.

### Security boundary
The publishable key is not an authorization mechanism. User access must be enforced through authenticated identity and database RLS policies. Those policies are part of upcoming milestones.

## B0 deployment walkthrough

**Decision:** Use Vercel Git integration with the original Twiggy-genie repository.

**Alternative rejected:** Keeping a separate temporary repository as the deployment source.

**Known flaw:** The health endpoint verifies database connectivity only, not application-level security or functionality.

**Likely judge question:** How do you verify the deployed backend is connected to the database?

**Answer:** The production `/api/health` endpoint invokes the Supabase `health_check()` RPC and returns success only when the expected database response is received.


## B1 — Judge walkthrough notes
- Decision: preserve original dataset IDs and use relational tables with database constraints.
- Rejected alternative: public client access to raw catalog tables, because restaurant descriptions contain prompt-injection attempts.
- Known flaw to explain: RLS is enabled but not forced; trusted server access must still use explicit authorization and safe query boundaries.
- Likely judge question: How do you prevent malicious restaurant descriptions from overriding user instructions? Answer: treat them as untrusted data, exclude them from model and MCP outputs, and enforce order rules independently.

## B2 — Authentication walkthrough

### What exists
- Signup and login using Supabase Auth.
- Email confirmation through `/auth/confirm`.
- Automatic profile creation through a PostgreSQL trigger.
- Protected `/dashboard` route with server-side user verification.
- Logout through a server action.
- Profile data scoped to the authenticated user's UID.

### Important files
- `app/login/page.tsx`: signup and login interface.
- `app/login/actions.ts`: signup, sign-in and sign-out server actions.
- `app/auth/confirm/route.ts`: PKCE email confirmation callback.
- `app/dashboard/page.tsx`: protected dashboard and profile display.
- `supabase/migrations/20261224000200_create_profiles.sql`: profile table, RLS policies and triggers.

### Decision
Use Supabase Auth with server-managed cookies and a profile row keyed by the auth user's UUID.

### Alternative rejected
Manually storing bearer credentials in local storage. This would complicate secure server-side session validation and cookie handling.

### Known flaw / remaining work
MCP token issuance and authentication are not yet implemented. The profile currently has no user-editable preferences interface. Authentication tests have been performed manually; automated coverage is still needed.

### Likely judge question
How do you prevent one user from reading another user's profile?

Answer: The dashboard obtains the authenticated user from Supabase on the server and queries the profile using that user's UUID. The profiles table also has RLS policies requiring `auth.uid() = id`.

### Another likely judge question
Why is diet initially unset?

Answer: The application must not assume dietary preferences. An unset diet remains unset until the user explicitly provides one.

### Next
Implement hashed MCP bearer tokens and authenticate the first live MCP tool.

## B2 — MCP authentication walkthrough

### Implemented
- Dashboard token creation, one-time display, copy and revocation.
- Random bearer credentials with SHA-256 hashes stored in PostgreSQL.
- Expiry enforcement and last-used timestamps.
- Authenticated MCP endpoint at `/api/mcp`.
- Initial `health` tool.

### Decision
Use opaque bearer tokens rather than exposing Supabase user credentials to external MCP clients.

### Alternative rejected
Store plaintext API tokens in the database. A database read would expose usable credentials.

### Known flaw / remaining work
The MCP endpoint has not yet passed live Inspector tests. Rate limiting and automated security tests remain outstanding. External MCP bearer authentication also cannot prove that a human approved an order; ordering will require its own explicit confirmation contract.

### Likely judge question
How can a leaked database snapshot expose a user's MCP credentials?

Answer: The database stores only SHA-256 hashes of high-entropy random tokens. The original token cannot feasibly be recovered from its hash.

### Next
Deploy the endpoint and test missing, invalid, valid, revoked and expired credentials.

### B2 Judge Walkthrough Update

**Verified decision:** Opaque random bearer tokens are stored only as SHA-256 hashes. The live endpoint verifies tokens before passing authenticated context to the MCP server.

**Rejected alternative:** Storing plaintext tokens in the database would expose reusable credentials if the database were compromised.

**Verified behavior:** Missing and invalid tokens are rejected; a valid token can initialize the MCP session, discover tools, and execute the health tool.

**Known limitations:** Only the health tool is currently registered. Rate limiting and automated authentication tests remain pending. External MCP clients cannot prove that a human personally approved an order.

**Likely judge question:** How do you prove the caller is authenticated?  
**Answer:** The endpoint validates the bearer token against its SHA-256 hash in Supabase, checks revocation and expiry, and passes the resolved user identity into the MCP request context.
