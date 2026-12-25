drop function if exists public.resolve_mcp_token(text);

create function public.resolve_mcp_token(
  p_token_hash text
)
returns table (
  user_id uuid,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_token_hash is null
     or p_token_hash !~ '^[a-f0-9]{64}$' then
    return;
  end if;

  return query
  update public.mcp_tokens t
  set last_used_at = clock_timestamp()
  where t.token_hash = p_token_hash
    and t.revoked_at is null
    and t.expires_at > clock_timestamp()
  returning t.user_id, t.expires_at;
end;
$$;

revoke all on function public.resolve_mcp_token(text)
  from public;

grant execute on function public.resolve_mcp_token(text)
  to anon, authenticated;
