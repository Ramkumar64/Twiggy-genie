-- The trusted server-side client reads these private tables with the Supabase
-- secret key. Keep browser roles ungranted; service_role bypasses RLS but still
-- needs explicit SQL privileges when automatic grants are disabled.

grant select on table public.profiles, public.restaurants, public.dishes
  to service_role;
