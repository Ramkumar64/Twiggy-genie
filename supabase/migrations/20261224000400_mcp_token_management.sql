create or replace function public.list_my_mcp_tokens()
returns table (
  id uuid,
  label text,
  created_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  return query
  select
    t.id, t.label, t.created_at,
    t.expires_at, t.revoked_at, t.last_used_at
  from public.mcp_tokens t
  where t.user_id = v_user_id
  order by t.created_at desc;
end;
$$;

create or replace function public.revoke_my_mcp_token(
  p_token_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_count integer;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  update public.mcp_tokens
  set revoked_at = clock_timestamp()
  where id = p_token_id
    and user_id = v_user_id
    and revoked_at is null;

  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.list_my_mcp_tokens()
  from public, anon;
grant execute on function public.list_my_mcp_tokens()
  to authenticated;

revoke all on function public.revoke_my_mcp_token(uuid)
  from public, anon;
grant execute on function public.revoke_my_mcp_token(uuid)
  to authenticated;
