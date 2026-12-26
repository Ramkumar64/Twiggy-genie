-- Limit internal trigger/RPC entry points to the roles that need them.
-- The token resolver remains callable by anon because the MCP handshake uses
-- the publishable key without a logged-in Supabase user; authenticated clients
-- do not need to call it directly.

revoke all on function public.handle_new_user()
  from public, anon, authenticated;
grant execute on function public.handle_new_user() to supabase_auth_admin;

revoke all on function public.rls_auto_enable()
  from public, anon, authenticated;

revoke all on function public.resolve_mcp_token(text)
  from public, anon, authenticated;
grant execute on function public.resolve_mcp_token(text) to anon;

alter function public.health_check()
  set search_path = '';
