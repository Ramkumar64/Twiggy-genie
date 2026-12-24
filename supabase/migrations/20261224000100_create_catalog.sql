
create table if not exists public.restaurants (
    id text primary key
        check (id ~ '^R[0-9]{3}$'),
    name text not null,
    city text not null,
    cuisine text not null,
    description text not null,
    lat double precision not null
        check (lat between -90 and 90),
    lng double precision not null
        check (lng between -180 and 180),
    rating numeric(2,1) not null
        check (rating between 0 and 5),
    open_hours text not null,
    is_open boolean not null,
    price_band smallint not null
        check (price_band between 1 and 5),
    created_at timestamptz not null default now()
);

create table if not exists public.dishes (
    id text primary key
        check (id ~ '^D[0-9]{4}$'),
    restaurant_id text not null
        references public.restaurants(id)
        on update cascade
        on delete restrict,
    name text not null,
    veg_type text not null
        check (veg_type in ('veg', 'egg', 'nonveg')),
    jain_friendly boolean not null,
    spice_level smallint not null
        check (spice_level between 0 and 5),
    allergens text[] not null default '{}',
    price integer not null
        check (price >= 0),
    prep_minutes smallint not null
        check (prep_minutes > 0),
    rating numeric(2,1) not null
        check (rating between 0 and 5),
    created_at timestamptz not null default now()
);

create index if not exists restaurants_city_idx
    on public.restaurants(city);

create index if not exists restaurants_open_city_idx
    on public.restaurants(city, is_open);

create index if not exists dishes_restaurant_idx
    on public.dishes(restaurant_id);

create index if not exists dishes_veg_type_idx
    on public.dishes(veg_type);

create index if not exists dishes_price_idx
    on public.dishes(price);

create index if not exists dishes_allergens_idx
    on public.dishes using gin(allergens);

alter table public.restaurants enable row level security;
alter table public.dishes enable row level security;

-- No anon/authenticated policies or table grants:
-- catalog access will be implemented through trusted server-side code.
