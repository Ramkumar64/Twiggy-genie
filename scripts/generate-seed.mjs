
import fs from "node:fs";
import path from "node:path";

const source = path.resolve("data/seed/twiggy_genie_v1");
const output = path.resolve("data/seed/catalog_seed.sql");

const restaurants = JSON.parse(
  fs.readFileSync(path.join(source, "restaurants.json"), "utf8")
);
const dishes = JSON.parse(
  fs.readFileSync(path.join(source, "dishes.json"), "utf8")
);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(Array.isArray(restaurants), "restaurants.json must contain an array");
assert(Array.isArray(dishes), "dishes.json must contain an array");
assert(restaurants.length === 120, `Expected 120 restaurants, got ${restaurants.length}`);
assert(dishes.length === 3000, `Expected 3000 dishes, got ${dishes.length}`);

const restaurantIds = new Set(restaurants.map((r) => r.id));
const dishIds = new Set();

for (const r of restaurants) {
  for (const field of [
    "id", "name", "city", "cuisine", "description",
    "lat", "lng", "rating", "open_hours", "is_open", "price_band"
  ]) {
    assert(r[field] !== undefined && r[field] !== null, `Restaurant ${r.id}: missing ${field}`);
  }
  assert(/^R\d{3}$/.test(r.id), `Invalid restaurant ID: ${r.id}`);
}

for (const d of dishes) {
  assert(/^D\d{4}$/.test(d.id), `Invalid dish ID: ${d.id}`);
  assert(!dishIds.has(d.id), `Duplicate dish ID: ${d.id}`);
  dishIds.add(d.id);
  assert(restaurantIds.has(d.restaurant_id), `Orphan dish: ${d.id}`);
  assert(["veg", "egg", "nonveg"].includes(d.veg_type), `Invalid veg_type: ${d.id}`);
  assert(Array.isArray(d.allergens), `Invalid allergens array: ${d.id}`);
}

assert(new Set(restaurants.map((r) => r.id)).size === 120, "Duplicate restaurant IDs");

function sqlJson(value) {
  return `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
}

const restaurantJson = sqlJson(restaurants);
const dishJson = sqlJson(dishes);

const sql = `-- Generated from the official Twiggy Genie dataset.
-- Do not edit manually. Regenerate with: node scripts/generate-seed.mjs

begin;

with source as (
  select *
  from jsonb_to_recordset(${restaurantJson}) as x(
    id text,
    name text,
    city text,
    cuisine text,
    description text,
    lat double precision,
    lng double precision,
    rating numeric,
    open_hours text,
    is_open boolean,
    price_band smallint
  )
)
insert into public.restaurants (
  id, name, city, cuisine, description, lat, lng,
  rating, open_hours, is_open, price_band
)
select
  id, name, city, cuisine, description, lat, lng,
  rating, open_hours, is_open, price_band
from source
on conflict (id) do update set
  name = excluded.name,
  city = excluded.city,
  cuisine = excluded.cuisine,
  description = excluded.description,
  lat = excluded.lat,
  lng = excluded.lng,
  rating = excluded.rating,
  open_hours = excluded.open_hours,
  is_open = excluded.is_open,
  price_band = excluded.price_band;

with source as (
  select *
  from jsonb_to_recordset(${dishJson}) as x(
    id text,
    restaurant_id text,
    name text,
    veg_type text,
    jain_friendly boolean,
    spice_level smallint,
    allergens jsonb,
    price integer,
    prep_minutes smallint,
    rating numeric
  )
)
insert into public.dishes (
  id, restaurant_id, name, veg_type, jain_friendly,
  spice_level, allergens, price, prep_minutes, rating
)
select
  id,
  restaurant_id,
  name,
  veg_type,
  jain_friendly,
  spice_level,
  coalesce(
    array(select jsonb_array_elements_text(allergens)),
    '{}'::text[]
  ),
  price,
  prep_minutes,
  rating
from source
on conflict (id) do update set
  restaurant_id = excluded.restaurant_id,
  name = excluded.name,
  veg_type = excluded.veg_type,
  jain_friendly = excluded.jain_friendly,
  spice_level = excluded.spice_level,
  allergens = excluded.allergens,
  price = excluded.price,
  prep_minutes = excluded.prep_minutes,
  rating = excluded.rating;

commit;
`;

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, sql, "utf8");

console.log("Seed SQL generated successfully.");
console.log(`Restaurants: ${restaurants.length}`);
console.log(`Dishes: ${dishes.length}`);
console.log(`Output: ${output}`);
console.log(`File size: ${fs.statSync(output).size} bytes`);
