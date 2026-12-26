-- Preserve the active-cart mutation guard while allowing normal FK cascades
-- when a cart or auth user is deleted. Placed carts remain immutable.

create or replace function public.bump_cart_version()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cart_id uuid;
  v_updated integer;
begin
  if tg_op = 'UPDATE' and old.cart_id <> new.cart_id then
    raise exception 'Cart association cannot be changed.'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then
    v_cart_id := old.cart_id;
  else
    v_cart_id := new.cart_id;
  end if;

  update public.carts
  set version = version + 1, updated_at = clock_timestamp()
  where id = v_cart_id and status = 'active';

  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- During ON DELETE CASCADE the parent cart is no longer visible to this
  -- transaction. Permit the child delete; an existing placed cart still blocks it.
  if tg_op = 'DELETE' and not exists (
    select 1 from public.carts where id = v_cart_id
  ) then
    return old;
  end if;

  raise exception 'Cart is no longer active; its items cannot be changed.'
    using errcode = '55000';
end;
$$;

create or replace function public.upsert_cart_item_with_rules(
  p_user_id uuid,
  p_cart_id uuid,
  p_expected_version bigint,
  p_dish_id text,
  p_quantity integer,
  p_rules jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cart public.carts%rowtype;
  v_city text;
  v_version bigint;
  v_item_count integer;
begin
  if p_user_id is null or p_cart_id is null or p_expected_version is null
     or p_dish_id is null or p_dish_id !~ '^D[0-9]{4}$'
     or p_quantity is null or p_quantity not between 1 and 20
     or not public.validate_twiggy_cart_rules(p_rules) then
    raise exception 'Invalid cart mutation request.' using errcode = '22023';
  end if;

  select * into v_cart
  from public.carts
  where id = p_cart_id and user_id = p_user_id and status = 'active'
  for update;

  if not found then
    raise exception 'Active cart not found.' using errcode = 'P0002';
  end if;
  if v_cart.version <> p_expected_version then
    raise exception 'Cart changed while the item was being added. Retry against the latest cart.'
      using errcode = '40001';
  end if;

  select city into v_city from public.profiles where id = p_user_id for share;
  if v_city is null then
    raise exception 'Food profile not found.' using errcode = 'P0002';
  end if;

  perform 1
  from public.dishes d
  join public.restaurants r on r.id = d.restaurant_id
  where d.id = p_dish_id and r.city = v_city and r.is_open is true;

  if not found then
    raise exception 'Dish or restaurant is unavailable in your selected city.'
      using errcode = '22023';
  end if;

  update public.carts
  set rules = p_rules, updated_at = clock_timestamp()
  where id = p_cart_id and user_id = p_user_id and status = 'active';

  insert into public.cart_items(cart_id, dish_id, quantity)
  values (p_cart_id, p_dish_id, p_quantity)
  on conflict (cart_id, dish_id)
  do update set quantity = excluded.quantity, updated_at = clock_timestamp();

  -- The cart_items trigger increments the version in this same transaction.
  select version into v_version from public.carts where id = p_cart_id;
  select count(*) into v_item_count from public.cart_items where cart_id = p_cart_id;

  return jsonb_build_object(
    'cartVersion', v_version,
    'itemCount', v_item_count,
    'quantity', p_quantity
  );
end;
$$;

revoke all on function public.upsert_cart_item_with_rules(uuid, uuid, bigint, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.upsert_cart_item_with_rules(uuid, uuid, bigint, text, integer, jsonb)
  to service_role;
