import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve("data/seed/twiggy_genie_v1");
const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"));
const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"));
const intents = JSON.parse(fs.readFileSync(path.join(dataDir, "intents.json"), "utf8"));

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const allergens = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"];

test("official catalog contains 120 restaurants, 3,000 dishes and 40 intents", () => {
  assert.equal(restaurants.length, 120);
  assert.equal(dishes.length, 3000);
  assert.equal(intents.length, 40);
});

test("original restaurant and dish IDs are unique and preserved", () => {
  const restaurantIds = restaurants.map((item) => item.id);
  const dishIds = dishes.map((item) => item.id);
  assert.equal(new Set(restaurantIds).size, 120);
  assert.equal(new Set(dishIds).size, 3000);
  assert.ok(restaurantIds.every((id) => /^R\d{3}$/.test(id)));
  assert.ok(dishIds.every((id) => /^D\d{4}$/.test(id)));
  assert.equal(restaurantIds[0], "R001");
  assert.equal(restaurantIds.at(-1), "R120");
  assert.equal(dishIds[0], "D0001");
  assert.equal(dishIds.at(-1), "D3000");
});

test("all six supported cities contain exactly twenty restaurants", () => {
  assert.deepEqual([...new Set(restaurants.map((item) => item.city))].sort(), [...cities].sort());
  for (const city of cities) {
    assert.equal(restaurants.filter((item) => item.city === city).length, 20);
  }
});

test("every restaurant has exactly twenty-five dishes and no dish is orphaned", () => {
  const restaurantIds = new Set(restaurants.map((item) => item.id));
  const counts = new Map();
  for (const dish of dishes) {
    assert.ok(restaurantIds.has(dish.restaurant_id), `Orphan dish ${dish.id}`);
    counts.set(dish.restaurant_id, (counts.get(dish.restaurant_id) ?? 0) + 1);
  }
  assert.equal(counts.size, 120);
  for (const restaurant of restaurants) {
    assert.equal(counts.get(restaurant.id), 25, `Wrong dish count for ${restaurant.id}`);
  }
});

test("dish diet and allergen metadata use only the supported vocabulary", () => {
  for (const dish of dishes) {
    assert.ok(["veg", "egg", "nonveg"].includes(dish.veg_type), dish.id);
    assert.equal(typeof dish.jain_friendly, "boolean", dish.id);
    assert.ok(Array.isArray(dish.allergens), dish.id);
    for (const allergen of dish.allergens) assert.ok(allergens.includes(allergen), `${dish.id}: ${allergen}`);
    assert.ok(Number.isSafeInteger(dish.price) && dish.price >= 0, dish.id);
    assert.ok(Number.isInteger(dish.prep_minutes) && dish.prep_minutes > 0, dish.id);
  }
});

test("each supplied intent has a stable unique ID and a valid city profile", () => {
  const ids = intents.map((intent) => intent.id);
  assert.equal(new Set(ids).size, 40);
  for (const intent of intents) {
    assert.ok(cities.includes(intent.profile.city), `Intent ${intent.id}`);
    assert.equal(typeof intent.text, "string");
    assert.ok(intent.text.length > 0);
    assert.ok(intent.expect && typeof intent.expect === "object");
  }
});
