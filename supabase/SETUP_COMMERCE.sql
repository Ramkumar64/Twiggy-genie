-- Twiggy Genie: commerce, delivery and rate-limit setup.
-- Run once in Supabase SQL Editor AFTER the existing catalog, profile,
-- and MCP-token migrations and after the catalog seed has been applied.
-- This file combines the three dated migrations below for convenience.
-- For Supabase CLI workflows, use the dated migration files instead.
--
-- Required order:
-- 20261227000100_create_commerce.sql
-- 20261227000200_harden_delivery_coordinates.sql
-- 20261227000300_add_mcp_rate_limit.sql
--
-- The script is transactional: all schema changes commit together or roll back.

begin;

\n-- ===== supabase/migrations/20261227000100_create_commerce.sql =====\n\n-- Twiggy Genie commerce and delivery foundation.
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
  rules_hash text not null check (rules_hash ~ '^[a-f0-9]{64}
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
security definer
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
security definer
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
),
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
security definer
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
security definer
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
\n\n-- ===== supabase/migrations/20261227000200_harden_delivery_coordinates.sql =====\n\n-- Tighten the delivery coordinate pair constraint for all-or-none values.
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
\n\n-- ===== supabase/migrations/20261227000300_add_mcp_rate_limit.sql =====\n\n-- Per-user fixed-window MCP rate limiter.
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


commit;
