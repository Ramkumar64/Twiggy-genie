-- The cart mutation RPC locks the profile city while validating the saved city.
-- PostgreSQL requires UPDATE privilege for SELECT ... FOR SHARE; grant it only
-- on the city column so service_role cannot directly mutate other profile fields.
grant update (city) on table public.profiles to service_role;
