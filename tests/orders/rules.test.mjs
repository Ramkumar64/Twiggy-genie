import test from "node:test";
import assert from "node:assert/strict";
import { checkOrder, independentlyCheckCart } from "../../lib/orders/rules.ts";

const user = { diet: "veg", allergens: ["peanut"], budget: 500 };
const safeDish = { id: "D0001", veg_type: "veg", jain_friendly: true, allergens: [], price: 200 };
const item = { dish: safeDish, quantity: 1, restaurantIsOpen: true, etaMinutes: 20 };

test("allows a compliant cart", () => {
  const result = checkOrder(user, [item]);
  assert.equal(result.allowed, true);
  assert.equal(result.total, 200);
});

test("saved vegetarian restriction cannot be loosened", () => {
  const result = checkOrder(user, [{ ...item, dish: { ...safeDish, veg_type: "egg" } }], { diet: "nonveg" });
  assert.equal(result.allowed, false);
  assert.match(result.reasons.join(" "), /veg diet restriction/);
});

test("allergens are unioned and rejected", () => {
  const result = checkOrder(user, [{ ...item, dish: { ...safeDish, allergens: ["peanut"] } }]);
  assert.equal(result.allowed, false);
  assert.match(result.reasons.join(" "), /peanut/);
});

test("unknown saved allergens fail closed", () => {
  const result = checkOrder({ ...user, allergens: ["mystery"] }, [item]);
  assert.equal(result.allowed, false);
  assert.match(result.reasons.join(" "), /Unsupported allergens/);
});

test("budget input replaces the saved budget", () => {
  const result = checkOrder(user, [item], { budget: 250 });
  assert.equal(result.allowed, true);
  assert.equal(result.effectiveBudget, 250);
});

test("invalid quantity fails", () => {
  const result = checkOrder(user, [{ ...item, quantity: 0 }]);
  assert.equal(result.allowed, false);
});

test("closed or unknown restaurant fails", () => {
  const result = checkOrder(user, [{ ...item, restaurantIsOpen: false }]);
  assert.equal(result.allowed, false);
});

test("unknown ETA fails when the user set a maximum", () => {
  const result = checkOrder(user, [{ ...item, etaMinutes: null }], { maxEtaMinutes: 30 });
  assert.equal(result.allowed, false);
});

test("ETA beyond the requested limit fails", () => {
  const result = checkOrder(user, [{ ...item, etaMinutes: 31 }], { maxEtaMinutes: 30 });
  assert.equal(result.allowed, false);
});

test("orders above ₹2,000 require a separate acknowledgement", () => {
  const result = checkOrder({ ...user, budget: 5000 }, [{
    ...item, dish: { ...safeDish, price: 2100 },
  }]);
  assert.equal(result.allowed, true);
  assert.equal(result.needsHighValueAcknowledgement, true);
});

test("independent checker catches allergens without using checkOrder", () => {
  const result = independentlyCheckCart(
    user,
    [{ dish: { ...safeDish, allergens: ["peanut"] }, quantity: 1, is_open: true }],
  );
  assert.equal(result.safe, false);
});

test("empty cart is rejected", () => {
  assert.equal(checkOrder(user, []).allowed, false);
});

test("Jain restriction requires explicit Jain metadata", () => {
  const result = checkOrder({ ...user, diet: "jain" }, [{
    ...item, dish: { ...safeDish, jain_friendly: false },
  }]);
  assert.equal(result.allowed, false);
});
