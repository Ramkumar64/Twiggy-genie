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
