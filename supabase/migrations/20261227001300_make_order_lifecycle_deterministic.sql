-- Make the demo lifecycle deterministic and reproducible: each authenticated track call
-- advances one state, rather than relying on wall-clock sleeps in a serverless deployment.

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
begin
  if p_user_id is null or p_order_id is null then
    raise exception 'A valid user and order are required.';
  end if;

  update public.orders o
  set status = case o.status
    when 'placed' then 'accepted'
    when 'accepted' then 'preparing'
    when 'preparing' then 'out_for_delivery'
    when 'out_for_delivery' then 'delivered'
    else o.status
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
