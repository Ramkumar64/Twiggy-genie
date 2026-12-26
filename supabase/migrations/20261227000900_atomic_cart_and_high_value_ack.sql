-- Atomic cart mutation/rule persistence and snapshot-bound high-value acknowledgement.
-- All RPCs are server-only and use the same cart/profile lock order as placement.

create or replace function public.validate_twiggy_cart_rules(p_rules jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_rules is null or jsonb_typeof(p_rules) is distinct from 'object' then
    return false;
  end if;

  if (p_rules - 'diet' - 'allergens' - 'budget' - 'maxEtaMinutes') <> '{}'::jsonb then
    return false;
  end if;

  if jsonb_typeof(p_rules->'allergens') is distinct from 'array' then
    return false;
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_rules->'allergens') as a(value)
    where jsonb_typeof(a.value) is distinct from 'string'
       or (a.value #>> '{}') not in ('dairy','egg','gluten','peanut','shellfish','soy','tree_nut')
  ) then
    return false;
  end if;

  if p_rules ? 'diet' and (
    jsonb_typeof(p_rules->'diet') is distinct from 'string'
    or p_rules->>'diet' not in ('veg','jain','eggetarian','nonveg')
  ) then
    return false;
  end if;

  if p_rules ? 'budget' and (
    jsonb_typeof(p_rules->'budget') is distinct from 'number'
    or (p_rules->>'budget') !~ '^[1-9][0-9]*$'
    or (p_rules->>'budget')::numeric > 2147483647
  ) then
    return false;
  end if;

  if p_rules ? 'maxEtaMinutes' and (
    jsonb_typeof(p_rules->'maxEtaMinutes') is distinct from 'number'
    or (p_rules->>'maxEtaMinutes') !~ '^[1-9][0-9]*$'
    or (p_rules->>'maxEtaMinutes')::integer not between 1 and 240
  ) then
    return false;
  end if;

  return true;
exception when others then
  return false;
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

  select city into v_city from public.profiles where id = p_user_id;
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

create or replace function public.save_cart_rules(
  p_user_id uuid,
  p_cart_id uuid,
  p_expected_version bigint,
  p_rules jsonb
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cart public.carts%rowtype;
  v_version bigint;
begin
  if p_user_id is null or p_cart_id is null or p_expected_version is null
     or not public.validate_twiggy_cart_rules(p_rules) then
    raise exception 'Invalid cart rules request.' using errcode = '22023';
  end if;

  select * into v_cart
  from public.carts
  where id = p_cart_id and user_id = p_user_id and status = 'active'
  for update;

  if not found then
    raise exception 'Active cart not found.' using errcode = 'P0002';
  end if;
  if v_cart.version <> p_expected_version then
    raise exception 'Cart changed while the order was being previewed. Preview again.'
      using errcode = '40001';
  end if;

  update public.carts
  set rules = p_rules,
      version = version + 1,
      updated_at = clock_timestamp()
  where id = p_cart_id and user_id = p_user_id and status = 'active'
  returning version into v_version;

  return v_version;
end;
$$;

create or replace function public.acknowledge_high_value_confirmation(
  p_user_id uuid,
  p_acknowledgement_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_confirmation public.order_confirmations%rowtype;
  v_cart public.carts%rowtype;
  v_profile public.profiles%rowtype;
  v_total bigint;
  v_item_count bigint;
begin
  if p_user_id is null or p_acknowledgement_id is null then
    raise exception 'Invalid high-value acknowledgement.' using errcode = '22023';
  end if;

  select * into v_confirmation
  from public.order_confirmations
  where id = p_acknowledgement_id and user_id = p_user_id
  for update;

  if not found or v_confirmation.used_at is not null
     or v_confirmation.expires_at <= clock_timestamp() then
    raise exception 'Acknowledgement preview is invalid or expired.' using errcode = 'P0002';
  end if;

  select * into v_cart
  from public.carts
  where id = v_confirmation.cart_id
    and user_id = p_user_id
    and status = 'active'
  for update;

  if not found or v_cart.version <> v_confirmation.cart_version then
    raise exception 'Cart changed after the high-value preview. Preview it again.'
      using errcode = '40001';
  end if;

  if v_confirmation.rules_snapshot is distinct from v_cart.rules then
    raise exception 'Cart rules changed after the high-value preview. Preview it again.'
      using errcode = '40001';
  end if;

  select * into v_profile
  from public.profiles
  where id = p_user_id
  for share;

  if not found or v_confirmation.profile_snapshot is distinct from jsonb_build_object(
    'city', v_profile.city,
    'diet', v_profile.diet,
    'allergens', v_profile.allergens,
    'budget', v_profile.budget,
    'delivery_address', v_profile.delivery_address,
    'delivery_lat', v_profile.delivery_lat,
    'delivery_lng', v_profile.delivery_lng
  ) then
    raise exception 'Food profile or delivery location changed after preview. Preview again.'
      using errcode = '40001';
  end if;

  select coalesce(sum(d.price::bigint * ci.quantity::bigint), 0), count(*)
  into v_total, v_item_count
  from public.cart_items ci
  join public.dishes d on d.id = ci.dish_id
  where ci.cart_id = v_cart.id;

  if v_item_count = 0 or v_total <> v_confirmation.total
     or v_total <= 2000 then
    raise exception 'The order no longer matches the high-value preview. Preview again.'
      using errcode = '40001';
  end if;

  update public.order_confirmations
  set high_value_acknowledged = true
  where id = v_confirmation.id and user_id = p_user_id and used_at is null;

  return jsonb_build_object(
    'confirmationId', v_confirmation.id,
    'total', v_confirmation.total,
    'etaMinutes', v_confirmation.eta_minutes,
    'expiresAt', v_confirmation.expires_at,
    'acknowledged', true
  );
end;
$$;

revoke all on function public.validate_twiggy_cart_rules(jsonb) from public, anon, authenticated;
revoke all on function public.upsert_cart_item_with_rules(uuid, uuid, bigint, text, integer, jsonb)
  from public, anon, authenticated;
revoke all on function public.save_cart_rules(uuid, uuid, bigint, jsonb)
  from public, anon, authenticated;
revoke all on function public.acknowledge_high_value_confirmation(uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.validate_twiggy_cart_rules(jsonb) to service_role;
grant execute on function public.upsert_cart_item_with_rules(uuid, uuid, bigint, text, integer, jsonb)
  to service_role;
grant execute on function public.save_cart_rules(uuid, uuid, bigint, jsonb)
  to service_role;
grant execute on function public.acknowledge_high_value_confirmation(uuid, uuid)
  to service_role;
