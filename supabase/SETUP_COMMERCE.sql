-- Twiggy Genie: commerce, delivery and security setup.
-- Apply after the existing catalog/profile/MCP-token migrations and catalog seed.
-- Run once in Supabase SQL Editor, or apply the dated commerce migrations using
-- the Supabase CLI. All changes run as a single transaction in this script.

begin;


-- ===== supabase/migrations/20261227000100_create_commerce.sql =====

-- Twiggy Genie commerce and delivery foundation.
-- Apply after the catalog, profiles, and MCP token migrations.

alter table public.profiles
  add column if not exists delivery_address text,
  add column if not exists delivery_lat double precision,
  add column if not exists delivery_lng double precision;

alter table public.profiles
  drop constraint if exists profiles_delivery_coordinates_check;
alter table public.profiles
  add constraint profiles_delivery_coordinates_check
  check (
    (delivery_lat is null and delivery_lng is null)
    or
    (delivery_lat between -90 and 90 and delivery_lng between -180 and 180)
  );

alter table public.profiles
  drop constraint if exists profiles_delivery_address_check;
alter table public.profiles
  add constraint profiles_delivery_address_check
  check (delivery_address is null or length(trim(delivery_address)) between 5 and 250);

create table if not exists public.carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'placed', 'abandoned')),
  rules jsonb not null default '{}'::jsonb,
  version bigint not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists carts_one_active_per_user_idx
  on public.carts(user_id) where status = 'active';

create table if not exists public.cart_items (
  cart_id uuid not null references public.carts(id) on delete cascade,
  dish_id text not null references public.dishes(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (cart_id, dish_id)
);

create index if not exists cart_items_cart_idx on public.cart_items(cart_id);

create or replace function public.bump_cart_version()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cart_id uuid;
begin
  if tg_op = 'DELETE' then
    v_cart_id := old.cart_id;
  else
    v_cart_id := new.cart_id;
  end if;

  update public.carts
  set version = version + 1, updated_at = clock_timestamp()
  where id = v_cart_id and status = 'active';

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists cart_items_bump_version on public.cart_items;
create trigger cart_items_bump_version
after insert or update or delete on public.cart_items
for each row execute function public.bump_cart_version();

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  cart_id uuid not null references public.carts(id) on delete restrict,
  status text not null default 'placed'
    check (status in ('placed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')),
  total integer not null check (total > 0),
  delivery_address text not null check (length(trim(delivery_address)) between 5 and 250),
  eta_minutes integer not null check (eta_minutes > 0),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);

create index if not exists orders_user_created_idx
  on public.orders(user_id, created_at desc);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  dish_id text not null references public.dishes(id) on delete restrict,
  restaurant_id text not null references public.restaurants(id) on delete restrict,
  dish_name text not null,
  veg_type text not null,
  allergens text[] not null default '{}',
  unit_price integer not null check (unit_price >= 0),
  quantity integer not null check (quantity between 1 and 20)
);

create index if not exists order_items_order_idx on public.order_items(order_id);

create table if not exists public.order_confirmations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  cart_id uuid not null references public.carts(id) on delete cascade,
  cart_version bigint not null,
  total integer not null check (total > 0),
  eta_minutes integer not null check (eta_minutes > 0),
  rules_hash text not null check (rules_hash ~ '^[a-f0-9]{64}$'),
  high_value_acknowledged boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  check (expires_at > created_at)
);

create index if not exists order_confirmations_user_idx
  on public.order_confirmations(user_id, expires_at);

alter table public.carts enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_confirmations enable row level security;

revoke all on public.carts, public.cart_items, public.orders,
  public.order_items, public.order_confirmations from public, anon, authenticated;

grant all on public.carts, public.cart_items, public.orders,
  public.order_items, public.order_confirmations to service_role;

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
  v_order_id uuid;
  v_total integer;
  v_item_count integer;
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
  if v_confirmation.eta_minutes <> p_eta_minutes then
    raise exception 'Delivery estimate changed after preview. Preview it again.';
  end if;
  if v_confirmation.total > 2000 and not v_confirmation.high_value_acknowledged then
    raise exception 'Orders above ₹2,000 require a separate acknowledgement.';
  end if;

  select coalesce(sum(d.price * ci.quantity), 0), count(*)
  into v_total, v_item_count
  from public.cart_items ci
  join public.dishes d on d.id = ci.dish_id
  where ci.cart_id = v_cart.id;

  if v_item_count = 0 or v_total <> v_confirmation.total then
    raise exception 'Cart contents changed after preview. Preview it again.';
  end if;

  if exists (
    select 1
    from public.cart_items ci
    join public.dishes d on d.id = ci.dish_id
    join public.restaurants r on r.id = d.restaurant_id
    where ci.cart_id = v_cart.id and r.is_open is not true
  ) then
    raise exception 'A restaurant in this cart is closed.';
  end if;

  insert into public.orders (
    user_id, cart_id, status, total, delivery_address, eta_minutes
  )
  values (
    p_user_id, v_cart.id, 'placed', v_total, trim(p_delivery_address), p_eta_minutes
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

create or replace function public.cancel_my_order(
  p_user_id uuid,
  p_order_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_user_id is null or p_order_id is null then return false; end if;

  update public.orders
  set status = 'cancelled', cancelled_at = clock_timestamp()
  where id = p_order_id
    and user_id = p_user_id
    and status = 'placed';

  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.place_order_with_confirmation(uuid, uuid, text, text, integer)
  from public, anon, authenticated;
revoke all on function public.cancel_my_order(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.place_order_with_confirmation(uuid, uuid, text, text, integer)
  to service_role;
grant execute on function public.cancel_my_order(uuid, uuid)
  to service_role;


-- ===== supabase/migrations/20261227000200_harden_delivery_coordinates.sql =====

-- Tighten the delivery coordinate pair constraint for all-or-none values.
alter table public.profiles
  drop constraint if exists profiles_delivery_coordinates_check;
alter table public.profiles
  add constraint profiles_delivery_coordinates_check
  check (
    (delivery_lat is null and delivery_lng is null)
    or
    (delivery_lat is not null and delivery_lng is not null
      and delivery_lat between -90 and 90
      and delivery_lng between -180 and 180)
  );


-- ===== supabase/migrations/20261227000300_add_mcp_rate_limit.sql =====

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
security invoker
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


-- ===== supabase/migrations/20261227000400_validate_order_snapshot_in_transaction.sql =====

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


-- ===== supabase/migrations/20261227000500_add_commerce_fk_indexes.sql =====

-- Cover foreign-key lookups used by cart/order lifecycle and rate-limit cleanup.
create index if not exists cart_items_dish_id_idx
  on public.cart_items(dish_id);

create index if not exists order_confirmations_cart_id_idx
  on public.order_confirmations(cart_id);

create index if not exists order_items_dish_id_idx
  on public.order_items(dish_id);

create index if not exists order_items_restaurant_id_idx
  on public.order_items(restaurant_id);

create index if not exists orders_cart_id_idx
  on public.orders(cart_id);

create index if not exists mcp_rate_limit_windows_started_idx
  on public.mcp_rate_limit_windows(window_started_at);


-- ===== supabase/migrations/20261227000600_restrict_internal_function_execution.sql =====

-- Limit internal trigger/RPC entry points to the roles that need them.
-- The token resolver remains callable by anon because the MCP handshake uses
-- the publishable key without a logged-in Supabase user; authenticated clients
-- do not need to call it directly.

revoke all on function public.handle_new_user()
  from public, anon, authenticated;
grant execute on function public.handle_new_user() to supabase_auth_admin;

revoke all on function public.rls_auto_enable()
  from public, anon, authenticated;

revoke all on function public.resolve_mcp_token(text)
  from public, anon, authenticated;
grant execute on function public.resolve_mcp_token(text) to anon;

alter function public.health_check()
  set search_path = '';


-- ===== supabase/migrations/20261227000700_tighten_order_snapshot_validation.sql =====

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


-- ===== supabase/migrations/20261227000800_reject_mutations_on_placed_cart.sql =====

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


-- ===== supabase/migrations/20261227000900_atomic_cart_and_high_value_ack.sql =====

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


-- ===== supabase/migrations/20261227001000_allow_safe_cart_cascade_and_lock_profile.sql =====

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


-- ===== supabase/migrations/20261227001100_remove_redundant_indexes.sql =====

-- Remove indexes that duplicate the left prefix of an existing btree index.
-- cart_items_pkey covers cart_id lookups; restaurants_open_city_idx covers city-only lookups.
drop index if exists public.cart_items_cart_idx;
drop index if exists public.restaurants_city_idx;




-- ===== supabase/migrations/20261227001200_add_eval_tokens_and_order_simulator.sql =====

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


-- ===== supabase/migrations/20261227001300_make_order_lifecycle_deterministic.sql =====

-- Make the demo lifecycle deterministic: each authenticated track call advances one state.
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
    select o.status into v_status from public.orders o
    where o.id = p_order_id and o.user_id = p_user_id;
  end if;
  if v_status is null then raise exception 'Order not found.'; end if;
  return v_status;
end;
$$;
revoke all on function public.advance_order_status(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.advance_order_status(uuid, uuid)
  to service_role;

commit;

-- Source migration: 20261227001400_require_default_food_budget.sql
-- Migration 014: safe budget default and profile preference update.
-- Give normal authenticated users a conservative default budget while retaining the ability to edit it.
update public.profiles
set budget = 500
where budget is null;

alter table public.profiles
  alter column budget set default 500,
  alter column budget set not null;

alter table public.profiles
  drop constraint if exists profiles_budget_check;

alter table public.profiles
  add constraint profiles_budget_check
  check (budget between 1 and 100000);

-- All profile mutations now go through authenticated server actions and RPCs.
-- This prevents direct Data API updates from bypassing cart/profile snapshot checks.
revoke update on table public.profiles from public, anon, authenticated;

-- Keep the city, dietary preferences, and budget update atomic.
-- A city change is rejected while the user has items in an active cart.
-- A successful city change invalidates the saved delivery address and coordinates.
create or replace function public.save_food_preferences(
  p_user_id uuid,
  p_city text,
  p_diet text,
  p_allergens text[],
  p_budget integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_city text;
  v_cart_id uuid;
begin
  if p_user_id is null
     or p_city is null
     or p_diet is null
     or p_city not in ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')
     or p_diet not in ('veg', 'jain', 'eggetarian', 'nonveg')
     or p_budget is null or p_budget not between 1 and 100000
     or p_allergens is null
     or cardinality(p_allergens) > 7
     or exists (
       select 1
       from unnest(p_allergens) a
       where a is null or a not in ('dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut')
     )
  then
    raise exception 'Invalid food preferences.' using errcode = '22023';
  end if;

  -- Lock the active cart before the profile, matching the order-mutation lock order.
  select id into v_cart_id
  from public.carts
  where user_id = p_user_id and status = 'active'
  for update;

  if v_cart_id is not null and exists (
    select 1 from public.cart_items where cart_id = v_cart_id
  ) then
    raise exception 'Finish your active cart before changing food preferences.' using errcode = '55000';
  end if;

  select city into v_current_city
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception 'Food profile not found.' using errcode = 'P0002';
  end if;

  if v_current_city is distinct from p_city then
    update public.profiles
    set city = p_city,
        diet = p_diet,
        allergens = p_allergens,
        budget = p_budget,
        delivery_address = null,
        delivery_lat = null,
        delivery_lng = null
    where id = p_user_id;
  else
    update public.profiles
    set diet = p_diet,
        allergens = p_allergens,
        budget = p_budget
    where id = p_user_id;
  end if;
end;
$$;

revoke all on function public.save_food_preferences(uuid, text, text, text[], integer)
  from public, anon, authenticated;
grant execute on function public.save_food_preferences(uuid, text, text, text[], integer)
  to service_role;
-- Delivery location updates use the same server-only boundary as food preferences.
-- A location cannot change while a cart contains items, preventing stale previews.
create or replace function public.save_delivery_location(
  p_user_id uuid,
  p_delivery_address text,
  p_delivery_lat double precision,
  p_delivery_lng double precision
)
returns void
language plpgsql
security definer
set search_path = ''
as $
declare
  v_cart_id uuid;
begin
  if p_user_id is null
     or p_delivery_address is null
     or length(trim(p_delivery_address)) not between 5 and 250
     or p_delivery_lat is null or p_delivery_lat not between -90 and 90
     or p_delivery_lng is null or p_delivery_lng not between -180 and 180
  then
    raise exception 'Invalid delivery location.' using errcode = '22023';
  end if;

  -- Match the cart-before-profile lock order used by cart and preference updates.
  select id into v_cart_id
  from public.carts
  where user_id = p_user_id and status = 'active'
  for update;

  if v_cart_id is not null and exists (
    select 1 from public.cart_items where cart_id = v_cart_id
  ) then
    raise exception 'Finish your active cart before changing delivery location.' using errcode = '55000';
  end if;

  perform 1 from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Food profile not found.' using errcode = 'P0002';
  end if;

  update public.profiles
  set delivery_address = trim(p_delivery_address),
      delivery_lat = p_delivery_lat,
      delivery_lng = p_delivery_lng
  where id = p_user_id;
end;
$;

revoke all on function public.save_delivery_location(uuid, text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.save_delivery_location(uuid, text, double precision, double precision)
  to service_role;

