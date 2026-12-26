-- Bind final order placement to the exact saved profile and cart-rule snapshot.
-- Re-evaluate core food-safety and budget rules inside the placement transaction.

alter table public.order_confirmations
  add column if not exists rules_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists profile_snapshot jsonb not null default '{}'::jsonb;

create or replace function public.place_order_with_confirmation(
  p_user_id uuid,
  p_confirmation_id uuid,
  p_rules_hash text,
  p_delivery_address text,
  p_eta_minutes integer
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
  v_order_id uuid;
  v_total bigint;
  v_item_count bigint;
  v_effective_budget integer;
  v_max_eta integer;
  v_cart_diet text;
  v_cart_allergens text[] := array[]::text[];
  v_supported_allergens text[] := array['dairy','egg','gluten','peanut','shellfish','soy','tree_nut']::text[];
begin
  if p_user_id is null or p_confirmation_id is null then
    raise exception 'Invalid order confirmation.';
  end if;
  if p_rules_hash is null or p_rules_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid order rules fingerprint.';
  end if;
  if p_delivery_address is null or length(trim(p_delivery_address)) not between 5 and 250 then
    raise exception 'A valid delivery address is required.';
  end if;
  if p_eta_minutes is null or p_eta_minutes < 1 or p_eta_minutes > 600 then
    raise exception 'A valid delivery ETA is required.';
  end if;

  select * into v_confirmation
  from public.order_confirmations
  where id = p_confirmation_id and user_id = p_user_id
  for update;

  if not found or v_confirmation.used_at is not null
     or v_confirmation.expires_at <= clock_timestamp() then
    raise exception 'Confirmation is invalid, expired, or already used.';
  end if;

  select * into v_cart
  from public.carts
  where id = v_confirmation.cart_id
    and user_id = p_user_id
    and status = 'active'
  for update;

  if not found then
    raise exception 'Active cart not found.';
  end if;
  if v_cart.version <> v_confirmation.cart_version then
    raise exception 'Cart changed after preview. Preview it again.';
  end if;
  if v_confirmation.rules_hash <> p_rules_hash then
    raise exception 'Order rules changed after preview. Preview it again.';
  end if;
  if v_confirmation.rules_snapshot is distinct from v_cart.rules then
    raise exception 'Saved cart rules changed after preview. Preview it again.';
  end if;

  select * into v_profile
  from public.profiles
  where id = p_user_id
  for share;

  if not found then
    raise exception 'Food profile not found.';
  end if;

  if v_confirmation.profile_snapshot is distinct from jsonb_build_object(
    'city', v_profile.city,
    'diet', v_profile.diet,
    'allergens', v_profile.allergens,
    'budget', v_profile.budget,
    'delivery_address', v_profile.delivery_address,
    'delivery_lat', v_profile.delivery_lat,
    'delivery_lng', v_profile.delivery_lng
  ) then
    raise exception 'Saved profile or delivery location changed after preview. Preview again.';
  end if;

  if p_delivery_address <> v_profile.delivery_address then
    raise exception 'Delivery address changed after preview. Preview again.';
  end if;
  if v_profile.delivery_lat is null or v_profile.delivery_lng is null then
    raise exception 'A verified delivery location is required.';
  end if;

  if v_profile.diet is not null and v_profile.diet not in ('veg','jain','eggetarian','nonveg') then
    raise exception 'Saved diet preference is invalid.';
  end if;

  if v_profile.allergens is null or exists (
    select 1
    from unnest(v_profile.allergens) as a(value)
    where not (a.value = any(v_supported_allergens))
  ) then
    raise exception 'Saved allergen metadata is invalid.';
  end if;

  if v_cart.rules is null or jsonb_typeof(v_cart.rules->'allergens') is distinct from 'array' then
    raise exception 'Saved cart allergen rules are invalid.';
  end if;

  select coalesce(array_agg(a.value), array[]::text[])
  into v_cart_allergens
  from jsonb_array_elements_text(v_cart.rules->'allergens') as a(value);

  if exists (
    select 1
    from unnest(v_cart_allergens) as a(value)
    where not (a.value = any(v_supported_allergens))
  ) then
    raise exception 'Cart contains an unsupported allergen rule.';
  end if;

  v_cart_diet := v_cart.rules->>'diet';
  if v_cart_diet is not null and v_cart_diet not in ('veg','jain','eggetarian','nonveg') then
    raise exception 'Cart diet rule is invalid.';
  end if;

  if v_cart.rules ? 'budget' then
    if jsonb_typeof(v_cart.rules->'budget') is distinct from 'number' then
      raise exception 'Cart budget rule is invalid.';
    end if;
    v_effective_budget := (v_cart.rules->>'budget')::integer;
    if v_effective_budget <= 0 then
      raise exception 'Cart budget rule is invalid.';
    end if;
  else
    v_effective_budget := v_profile.budget;
  end if;

  if v_cart.rules ? 'maxEtaMinutes' then
    if jsonb_typeof(v_cart.rules->'maxEtaMinutes') is distinct from 'number' then
      raise exception 'Cart maximum ETA rule is invalid.';
    end if;
    v_max_eta := (v_cart.rules->>'maxEtaMinutes')::integer;
    if v_max_eta < 1 or v_max_eta > 240 then
      raise exception 'Cart maximum ETA rule is invalid.';
    end if;
    if p_eta_minutes > v_max_eta then
      raise exception 'Order ETA exceeds the requested maximum.';
    end if;
  end if;

  if v_confirmation.total > 2000 and not v_confirmation.high_value_acknowledged then
    raise exception 'Orders above ₹2,000 require a separate acknowledgement.';
  end if;

  select coalesce(sum(d.price::bigint * ci.quantity::bigint), 0), count(*)
  into v_total, v_item_count
  from public.cart_items ci
  join public.dishes d on d.id = ci.dish_id
  where ci.cart_id = v_cart.id;

  if v_item_count = 0 or v_total <> v_confirmation.total then
    raise exception 'Cart contents changed after preview. Preview it again.';
  end if;
  if v_total > 2147483647 then
    raise exception 'Cart total exceeds the supported amount.';
  end if;
  if v_effective_budget is not null and v_total > v_effective_budget then
    raise exception 'Cart total exceeds the current budget.';
  end if;

  if exists (
    select 1
    from public.cart_items ci
    join public.dishes d on d.id = ci.dish_id
    join public.restaurants r on r.id = d.restaurant_id
    where ci.cart_id = v_cart.id
      and (
        r.is_open is not true
        or r.city <> v_profile.city
        or d.veg_type is null
        or d.veg_type not in ('veg','egg','nonveg')
        or d.jain_friendly is null
        or d.allergens is null
        or exists (
          select 1 from unnest(d.allergens) as da(value)
          where not (da.value = any(v_supported_allergens))
        )
        or (d.allergens && (coalesce(v_profile.allergens, array[]::text[]) || v_cart_allergens))
        or ((v_profile.diet = 'veg' or v_cart_diet = 'veg') and d.veg_type <> 'veg')
        or ((v_profile.diet = 'jain' or v_cart_diet = 'jain')
            and (d.veg_type <> 'veg' or d.jain_friendly is not true))
        or ((v_profile.diet = 'eggetarian' or v_cart_diet = 'eggetarian')
            and d.veg_type not in ('veg','egg'))
      )
  ) then
    raise exception 'The cart no longer satisfies food-safety or restaurant availability rules.';
  end if;

  insert into public.orders (
    user_id, cart_id, status, total, delivery_address, eta_minutes
  )
  values (
    p_user_id, v_cart.id, 'placed', v_total::integer, trim(p_delivery_address), p_eta_minutes
  )
  returning id into v_order_id;

  insert into public.order_items (
    order_id, dish_id, restaurant_id, dish_name, veg_type, allergens, unit_price, quantity
  )
  select
    v_order_id, d.id, d.restaurant_id, d.name, d.veg_type, d.allergens, d.price, ci.quantity
  from public.cart_items ci
  join public.dishes d on d.id = ci.dish_id
  where ci.cart_id = v_cart.id;

  update public.order_confirmations
  set used_at = clock_timestamp()
  where id = v_confirmation.id and used_at is null;

  if not found then
    raise exception 'Confirmation was already consumed.';
  end if;

  update public.carts set status = 'placed', updated_at = clock_timestamp()
  where id = v_cart.id and status = 'active';

  return jsonb_build_object(
    'orderId', v_order_id,
    'status', 'placed',
    'total', v_total,
    'etaMinutes', p_eta_minutes
  );
end;
$$;

revoke all on function public.place_order_with_confirmation(uuid, uuid, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.place_order_with_confirmation(uuid, uuid, text, text, integer)
  to service_role;
