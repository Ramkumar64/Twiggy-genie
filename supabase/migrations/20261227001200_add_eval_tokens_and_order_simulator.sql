-- Complete the external evaluator contract and provide an isolated order lifecycle simulator.

alter table public.orders
  drop constraint if exists orders_status_check;
alter table public.orders
  add constraint orders_status_check
  check (status in ('placed', 'accepted', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'));

create or replace function public.advance_order_status(
  p_user_id uuid,
  p_order_id uuid
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null or p_order_id is null then
    raise exception 'A valid user and order are required.';
  end if;

  update public.orders o
  set status = case
    when v_now >= o.created_at + interval '75 seconds' then 'delivered'
    when v_now >= o.created_at + interval '50 seconds' then 'out_for_delivery'
    when v_now >= o.created_at + interval '25 seconds' then 'preparing'
    when v_now >= o.created_at + interval '10 seconds' then 'accepted'
    else 'placed'
  end
  where o.id = p_order_id
    and o.user_id = p_user_id
    and o.status not in ('cancelled', 'delivered')
  returning o.status into v_status;

  if v_status is null then
    select o.status into v_status
    from public.orders o
    where o.id = p_order_id and o.user_id = p_user_id;
  end if;

  if v_status is null then
    raise exception 'Order not found.';
  end if;
  return v_status;
end;
$$;

revoke all on function public.advance_order_status(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.advance_order_status(uuid, uuid)
  to service_role;

-- The official evaluator provisions one disposable user per sample intent. Store only
-- a keyed hash of the source IP and enforce a bounded provisioning window.
create table if not exists public.eval_token_rate_limits (
  ip_hash text primary key check (ip_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0)
);

alter table public.eval_token_rate_limits enable row level security;
revoke all on public.eval_token_rate_limits from public, anon, authenticated;
grant all on public.eval_token_rate_limits to service_role;

create or replace function public.consume_eval_token_rate_limit(
  p_ip_hash text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_count integer;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$'
     or p_limit < 1 or p_limit > 500
     or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid evaluation rate-limit arguments.';
  end if;

  insert into public.eval_token_rate_limits as current_window (
    ip_hash, window_started_at, request_count
  ) values (p_ip_hash, v_now, 1)
  on conflict (ip_hash) do update
  set window_started_at = case
        when current_window.window_started_at + make_interval(secs => p_window_seconds) <= v_now
          then v_now
        else current_window.window_started_at
      end,
      request_count = case
        when current_window.window_started_at + make_interval(secs => p_window_seconds) <= v_now
          then 1
        else current_window.request_count + 1
      end
  returning request_count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke all on function public.consume_eval_token_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_eval_token_rate_limit(text, integer, integer)
  to service_role;

-- Token verification now runs through the server-only Supabase service-role client.
-- Remove direct public/anon/authenticated access to the SECURITY DEFINER resolver.
revoke all on function public.resolve_mcp_token(text)
  from public, anon, authenticated;
grant execute on function public.resolve_mcp_token(text)
  to service_role;
