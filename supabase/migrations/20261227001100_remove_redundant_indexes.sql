-- Remove indexes that duplicate the left prefix of an existing btree index.
-- cart_items_pkey covers cart_id lookups; restaurants_open_city_idx covers city-only lookups.
drop index if exists public.cart_items_cart_idx;
drop index if exists public.restaurants_city_idx;
