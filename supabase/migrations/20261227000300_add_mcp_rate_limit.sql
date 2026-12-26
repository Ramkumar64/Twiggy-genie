-- Per-user fixed-window MCP rate limiter.
create table if not exists public.mcp_rate_limit_windows (
  user_id uuid not null references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  primary key (user_id, window_started_at)
);

alter table public.mcp_rate_limit_windows enable row level security;
revoke all on public.mcp_rate_limit_windows from public, anon, authenticated;
grant all on public.mcp_rate_limit_windows to service_role;

create or replace function public.consume_mcp_rate_limit(
  p_user_id uuid,
  p_limit integer default 60,
  p_window_seconds integer default 60
)
returns table (
  allowed boolean,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window timestamptz;
  v_count integer;
  v_retry integer;
begin
  if p_user_id is null
     or p_limit is null or p_limit < 1 or p_limit > 120
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'Invalid rate-limit parameters';
  end if;

  v_window := to_timestamp(
    floor(extract(epoch from v_now) / p_window_seconds) * p_window_seconds
  );

  insert into public.mcp_rate_limit_windows(user_id, window_started_at, request_count)
  values (p_user_id, v_window, 1)
  on conflict (user_id, window_started_at)
  do update set request_count = public.mcp_rate_limit_windows.request_count + 1
  returning request_count into v_count;

  v_retry := greatest(
    1,
    ceil(extract(epoch from (v_window + make_interval(secs => p_window_seconds) - clock_timestamp())))::integer
  );

  delete from public.mcp_rate_limit_windows
  where window_started_at < v_now - interval '1 day';

  return query select (v_count <= p_limit), v_retry;
end;
$$;

revoke all on function public.consume_mcp_rate_limit(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_mcp_rate_limit(uuid, integer, integer)
  to service_role;
