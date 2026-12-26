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
