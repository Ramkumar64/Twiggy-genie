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
as $$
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
$$;

revoke all on function public.save_delivery_location(uuid, text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.save_delivery_location(uuid, text, double precision, double precision)
  to service_role;
