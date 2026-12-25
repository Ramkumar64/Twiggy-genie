create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique
    check (token_hash ~ '^[a-f0-9]{64}$'),
  label text not null
    check (length(label) between 1 and 80),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  constraint mcp_tokens_expiry_check
    check (expires_at > created_at)
);

create index if not exists mcp_tokens_user_id_idx
  on public.mcp_tokens(user_id);

alter table public.mcp_tokens enable row level security;

revoke all on public.mcp_tokens from public, anon, authenticated;

create or replace function public.create_mcp_token(
  p_token_hash text,
  p_label text,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_token_id uuid;
  v_now timestamptz := clock_timestamp();
begin
  v_user_id := auth.uid();

  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid token hash';
  end if;

  if p_label is null or length(trim(p_label)) not between 1 and 80 then
    raise exception 'Invalid token label';
  end if;

  if p_expires_at <= v_now
     or p_expires_at > v_now + interval '90 days' then
    raise exception 'Token expiry must be within 90 days';
  end if;

  insert into public.mcp_tokens (
    user_id, token_hash, label, expires_at
  )
  values (
    v_user_id, p_token_hash, trim(p_label), p_expires_at
  )
  returning id into v_token_id;

  return v_token_id;
end;
$$;

create or replace function public.resolve_mcp_token(
  p_token_hash text
)
returns table(user_id uuid)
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
  returning t.user_id;
end;
$$;

revoke all on function public.create_mcp_token(text, text, timestamptz)
  from public, anon;
grant execute on function public.create_mcp_token(text, text, timestamptz)
  to authenticated;

revoke all on function public.resolve_mcp_token(text)
  from public;
grant execute on function public.resolve_mcp_token(text)
  to anon, authenticated;
