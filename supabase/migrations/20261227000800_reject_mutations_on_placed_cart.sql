-- Prevent cart items from being added/changed/deleted after checkout locks and places a cart.
-- The AFTER trigger must update exactly one active cart; otherwise the item mutation rolls back.

create or replace function public.bump_cart_version()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cart_id uuid;
  v_updated integer;
begin
  if tg_op = 'DELETE' then
    v_cart_id := old.cart_id;
  else
    v_cart_id := new.cart_id;
  end if;

  update public.carts
  set version = version + 1, updated_at = clock_timestamp()
  where id = v_cart_id and status = 'active';

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'Cart is no longer active; its items cannot be changed.'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
