import { createHash, randomUUID } from "node:crypto";
import { adminSupabase } from "@/lib/supabase/admin";
import { getUserFoodProfile, type FoodProfile } from "@/lib/catalog/queries";
import {
  checkOrder,
  independentlyCheckCart,
  HIGH_VALUE_ORDER_THRESHOLD,
  SUPPORTED_ALLERGENS,
  SUPPORTED_DIETS,
  type OrderCartItem,
  type OrderDish,
  type RequestedRules,
} from "@/lib/orders/rules";

type CartRuleState = {
  diet?: string;
  allergens: string[];
  budget?: number;
  maxEtaMinutes?: number;
};

type CartRecord = {
  id: string;
  user_id: string;
  rules: unknown;
  version: number;
  status: string;
};

type RestaurantRow = {
  id: string;
  city: string;
  is_open: boolean;
  lat: number;
  lng: number;
};

type DishRow = OrderDish & {
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  prep_minutes: number;
};

type CartRow = {
  dish: DishRow;
  restaurant: RestaurantRow;
  quantity: number;
  etaMinutes: number | null;
};

export class OrderServiceError extends Error {
  constructor(message: string, readonly code = "ORDER_ERROR") {
    super(message);
    this.name = "OrderServiceError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function effectiveRules(value: unknown): CartRuleState {
  if (!isRecord(value)) {
    throw new OrderServiceError("Saved cart rules are invalid; start a fresh cart.", "INVALID_SAVED_RULES");
  }

  if (!Array.isArray(value.allergens) || !value.allergens.every((item) => typeof item === "string")) {
    throw new OrderServiceError("Saved cart allergen rules are invalid.", "INVALID_SAVED_RULES");
  }
  const allergens = value.allergens.map((item) => item.trim().toLowerCase());
  const invalidAllergens = allergens.filter((item) =>
    !SUPPORTED_ALLERGENS.includes(item as typeof SUPPORTED_ALLERGENS[number]));
  if (invalidAllergens.length) {
    throw new OrderServiceError("Saved cart contains an unsupported allergen rule.", "INVALID_SAVED_RULES");
  }

  const result: CartRuleState = { allergens: [...new Set(allergens)] };
  if (value.diet !== undefined) {
    if (typeof value.diet !== "string" ||
        !SUPPORTED_DIETS.includes(value.diet as typeof SUPPORTED_DIETS[number])) {
      throw new OrderServiceError("Saved cart diet rule is invalid.", "INVALID_SAVED_RULES");
    }
    result.diet = value.diet;
  }
  if (value.budget !== undefined) {
    if (!Number.isSafeInteger(value.budget) || (value.budget as number) <= 0) {
      throw new OrderServiceError("Saved cart budget rule is invalid.", "INVALID_SAVED_RULES");
    }
    result.budget = value.budget as number;
  }
  if (value.maxEtaMinutes !== undefined) {
    if (!Number.isInteger(value.maxEtaMinutes) ||
        (value.maxEtaMinutes as number) < 1 || (value.maxEtaMinutes as number) > 240) {
      throw new OrderServiceError("Saved cart ETA rule is invalid.", "INVALID_SAVED_RULES");
    }
    result.maxEtaMinutes = value.maxEtaMinutes as number;
  }
  return result;
}

function combineDiet(current: string | undefined, requested: string | undefined): string | undefined {
  if (!requested) return current;
  if (!current) return requested;
  const rank: Record<string, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
  return rank[requested] > rank[current] ? requested : current;
}

function mergeRules(current: unknown, request: RequestedRules): CartRuleState {
  const saved = effectiveRules(current);
  if (request.diet !== undefined && !SUPPORTED_DIETS.includes(request.diet as typeof SUPPORTED_DIETS[number])) {
    throw new OrderServiceError("Unsupported diet preference.", "INVALID_DIET");
  }
  let requestedAllergens: string[] = [];
  if (request.allergens !== undefined) {
    if (!Array.isArray(request.allergens) || !request.allergens.every((a) => typeof a === "string")) {
      throw new OrderServiceError("Allergens must be an array of supported names.", "INVALID_ALLERGENS");
    }
    requestedAllergens = request.allergens.map((a) => a.trim().toLowerCase());
    const invalid = requestedAllergens.filter((a) =>
      !SUPPORTED_ALLERGENS.includes(a as typeof SUPPORTED_ALLERGENS[number]));
    if (invalid.length) {
      throw new OrderServiceError(`Unsupported allergen: ${invalid.join(", ")}.`, "INVALID_ALLERGENS");
    }
  }
  const next: CartRuleState = {
    allergens: [...new Set([...saved.allergens, ...requestedAllergens])],
  };
  const diet = combineDiet(saved.diet, request.diet);
  if (diet) next.diet = diet;
  if (request.budget !== undefined) {
    if (!Number.isSafeInteger(request.budget) || request.budget <= 0) {
      throw new OrderServiceError("Budget must be a positive whole number of rupees.", "INVALID_BUDGET");
    }
    next.budget = request.budget;
  } else if (saved.budget !== undefined) next.budget = saved.budget;

  if (request.maxEtaMinutes !== undefined) {
    if (!Number.isInteger(request.maxEtaMinutes) || request.maxEtaMinutes < 1 || request.maxEtaMinutes > 240) {
      throw new OrderServiceError("Maximum ETA must be between 1 and 240 minutes.", "INVALID_ETA");
    }
    next.maxEtaMinutes = saved.maxEtaMinutes === undefined
      ? request.maxEtaMinutes
      : Math.min(saved.maxEtaMinutes, request.maxEtaMinutes);
  } else if (saved.maxEtaMinutes !== undefined) next.maxEtaMinutes = saved.maxEtaMinutes;
  return next;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLng = radians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Transparent estimate, not a live routing promise:
 * straight-line distance × 1.25 road factor at 20 km/h, plus prep time.
 * A configured routing provider can replace this without changing the order contract.
 */
function estimateEta(dish: DishRow, restaurant: RestaurantRow, profile: FoodProfile): number | null {
  if (profile.delivery_lat === null || profile.delivery_lng === null) return null;
  const distance = haversineKm(restaurant.lat, restaurant.lng, profile.delivery_lat, profile.delivery_lng);
  const travelMinutes = Math.ceil((distance * 1.25 / 20) * 60);
  return dish.prep_minutes + travelMinutes;
}

async function getOrCreateCart(userId: string): Promise<CartRecord> {
  const { data: existing, error: lookupError } = await adminSupabase
    .from("carts").select("id, user_id, rules, version, status")
    .eq("user_id", userId).eq("status", "active").maybeSingle();
  if (lookupError) throw new OrderServiceError("Could not load your active cart.", "CART_LOOKUP_FAILED");
  if (existing) return existing as CartRecord;

  const { data: created, error } = await adminSupabase
    .from("carts").insert({ user_id: userId, rules: { allergens: [] } })
    .select("id, user_id, rules, version, status").single();
  if (!error && created) return created as CartRecord;

  // Another request may have created the unique active cart concurrently.
  const { data: raced } = await adminSupabase
    .from("carts").select("id, user_id, rules, version, status")
    .eq("user_id", userId).eq("status", "active").maybeSingle();
  if (raced) return raced as CartRecord;
  console.error("MCP active cart creation failed:", { code: error?.code, message: error?.message });
  throw new OrderServiceError("Could not create your cart.", "CART_CREATE_FAILED");
}

async function loadCartRows(cartId: string, profile: FoodProfile): Promise<CartRow[]> {
  const { data: itemRows, error: itemError } = await adminSupabase
    .from("cart_items").select("dish_id, quantity").eq("cart_id", cartId);
  if (itemError) throw new OrderServiceError("Could not load cart items.", "CART_ITEMS_FAILED");
  if (!itemRows?.length) return [];

  const dishIds = itemRows.map((row) => row.dish_id);
  const { data: dishes, error: dishError } = await adminSupabase
    .from("dishes")
    .select("id, restaurant_id, name, veg_type, jain_friendly, allergens, price, prep_minutes")
    .in("id", dishIds);
  if (dishError || !dishes) throw new OrderServiceError("Could not verify cart dishes.", "DISH_LOOKUP_FAILED");

  const restaurantIds = [...new Set(dishes.map((dish) => dish.restaurant_id))];
  const { data: restaurants, error: restaurantError } = await adminSupabase
    .from("restaurants").select("id, city, is_open, lat, lng")
    .in("id", restaurantIds);
  if (restaurantError || !restaurants) {
    throw new OrderServiceError("Could not verify restaurant availability.", "RESTAURANT_LOOKUP_FAILED");
  }

  const dishMap = new Map(dishes.map((dish) => [dish.id, dish as DishRow]));
  const restaurantMap = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant as RestaurantRow]));

  return itemRows.map((item) => {
    const dish = dishMap.get(item.dish_id);
    const restaurant = dish ? restaurantMap.get(dish.restaurant_id) : undefined;
    if (!dish || !restaurant || restaurant.city !== profile.city) {
      throw new OrderServiceError("A cart item is no longer available in your selected city.", "CART_ITEM_UNAVAILABLE");
    }
    return {
      dish,
      restaurant,
      quantity: item.quantity,
      etaMinutes: estimateEta(dish, restaurant, profile),
    };
  });
}

function toContractRows(rows: CartRow[]): OrderCartItem[] {
  return rows.map((row) => ({
    dish: row.dish,
    quantity: row.quantity,
    restaurantIsOpen: row.restaurant.is_open,
    etaMinutes: row.etaMinutes,
  }));
}

function profileSnapshot(profile: FoodProfile) {
  return {
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    budget: profile.budget,
    delivery_address: profile.delivery_address,
    delivery_lat: profile.delivery_lat,
    delivery_lng: profile.delivery_lng,
  };
}

function rulesFingerprint(rules: CartRuleState, profile: FoodProfile): string {
  const stable = {
    cartRules: {
      diet: rules.diet ?? null,
      allergens: [...rules.allergens].sort(),
      budget: rules.budget ?? null,
      maxEtaMinutes: rules.maxEtaMinutes ?? null,
    },
    savedProfile: {
      diet: profile.diet,
      allergens: Array.isArray(profile.allergens) ? [...profile.allergens].sort() : profile.allergens,
      budget: profile.budget,
      deliveryAddress: profile.delivery_address,
      deliveryLat: profile.delivery_lat,
      deliveryLng: profile.delivery_lng,
    },
  };
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

async function persistRules(
  userId: string,
  cartId: string,
  expectedVersion: number,
  rules: CartRuleState,
): Promise<number> {
  const { data, error } = await adminSupabase.rpc("save_cart_rules", {
    p_user_id: userId,
    p_cart_id: cartId,
    p_expected_version: expectedVersion,
    p_rules: rules,
  });
  if (error) {
    if (error.code === "40001") {
      throw new OrderServiceError("Your cart changed during preview. Please preview it again.", "CART_CHANGED");
    }
    console.error("Cart rule save failed:", { code: error.code, message: error.message });
    throw new OrderServiceError("Could not save the cart's food rules.", "CART_RULES_SAVE_FAILED");
  }
  const version = Number(data);
  if (!Number.isSafeInteger(version) || version < expectedVersion + 1) {
    throw new OrderServiceError("Cart version could not be verified.", "CART_VERSION_INVALID");
  }
  return version;
}

function checkCart(profile: FoodProfile, rows: CartRow[], rules: CartRuleState) {
  const check = checkOrder(
    { diet: profile.diet, allergens: profile.allergens, budget: profile.budget },
    toContractRows(rows),
    rules,
  );

  const independent = independentlyCheckCart(
    {
      diet: combineDiet(profile.diet ?? undefined, rules.diet) ?? null,
      allergens: [...new Set([
        ...(Array.isArray(profile.allergens) ? profile.allergens : []),
        ...rules.allergens,
      ])],
      budget: rules.budget ?? profile.budget,
    },
    rows.map((row) => ({
      dish: row.dish,
      quantity: row.quantity,
      is_open: row.restaurant.is_open,
    })),
  );
  return { check, independent };
}

export async function addToCart(
  userId: string,
  input: { dishId: string; quantity: number } & RequestedRules,
) {
  if (!/^D\d{4}$/.test(input.dishId)) {
    throw new OrderServiceError("Dish ID is invalid.", "INVALID_DISH_ID");
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 20) {
    throw new OrderServiceError("Quantity must be between 1 and 20.", "INVALID_QUANTITY");
  }

  const profile = await getUserFoodProfile(userId);
  const cart = await getOrCreateCart(userId);
  const rules = mergeRules(cart.rules, input);

  const { data: dishData, error: dishError } = await adminSupabase
    .from("dishes").select("id, restaurant_id, name, veg_type, jain_friendly, allergens, price, prep_minutes")
    .eq("id", input.dishId).maybeSingle();
  if (dishError || !dishData) throw new OrderServiceError("Dish not found.", "DISH_NOT_FOUND");

  const { data: restaurantData, error: restaurantError } = await adminSupabase
    .from("restaurants").select("id, city, is_open, lat, lng")
    .eq("id", dishData.restaurant_id).eq("city", profile.city).maybeSingle();
  if (restaurantError || !restaurantData) {
    throw new OrderServiceError("Dish is not available in your selected city.", "RESTAURANT_NOT_FOUND");
  }

  const currentRows = await loadCartRows(cart.id, profile);
  const dish = dishData as DishRow;
  const restaurant = restaurantData as RestaurantRow;
  const existing = currentRows.find((row) => row.dish.id === dish.id);
  const quantity = (existing?.quantity ?? 0) + input.quantity;
  if (quantity > 20) throw new OrderServiceError("A dish quantity cannot exceed 20.", "INVALID_QUANTITY");

  const proposed = currentRows.filter((row) => row.dish.id !== dish.id);
  proposed.push({
    dish,
    restaurant,
    quantity,
    etaMinutes: estimateEta(dish, restaurant, profile),
  });

  const { check, independent } = checkCart(profile, proposed, rules);
  if (!check.allowed) throw new OrderServiceError(check.reasons.join(" "), "ORDER_CONTRACT_REJECTED");
  if (!independent.safe) {
    console.error("Independent cart safety check rejected add:", independent.violations);
    throw new OrderServiceError("The cart failed an independent food-safety check.", "INDEPENDENT_SAFETY_REJECTED");
  }

  const { data: mutation, error: writeError } = await adminSupabase.rpc("upsert_cart_item_with_rules", {
    p_user_id: userId,
    p_cart_id: cart.id,
    p_expected_version: cart.version,
    p_dish_id: dish.id,
    p_quantity: quantity,
    p_rules: rules,
  });
  if (writeError) {
    if (writeError.code === "40001") {
      throw new OrderServiceError("Your cart changed while this item was being added. Please retry the add.", "CART_CHANGED");
    }
    console.error("Atomic cart item write failed:", { code: writeError.code, message: writeError.message });
    throw new OrderServiceError("Could not update your cart.", "CART_WRITE_FAILED");
  }
  const mutationResult = mutation as { cartVersion?: number; itemCount?: number } | null;
  if (!mutationResult || !Number.isSafeInteger(mutationResult.cartVersion) ||
      !Number.isSafeInteger(mutationResult.itemCount)) {
    throw new OrderServiceError("The cart update could not be verified.", "CART_WRITE_UNVERIFIED");
  }

  return {
    cartId: cart.id,
    itemCount: mutationResult.itemCount,
    total: check.total,
    item: { dishId: dish.id, name: dish.name, quantity },
    effectiveRules: rules,
  };
}

export async function viewCart(userId: string) {
  const profile = await getUserFoodProfile(userId);
  const cart = await getOrCreateCart(userId);
  const rows = await loadCartRows(cart.id, profile);
  const rules = effectiveRules(cart.rules);
  const { check, independent } = checkCart(profile, rows, rules);
  const total = rows.reduce((sum, row) => sum + row.dish.price * row.quantity, 0);
  return {
    cartId: cart.id, status: cart.status, version: cart.version,
    itemCount: rows.reduce((sum, row) => sum + row.quantity, 0), total,
    items: rows.map((row) => ({
      dishId: row.dish.id, restaurantId: row.restaurant.id,
      name: row.dish.name, quantity: row.quantity, unitPrice: row.dish.price,
      lineTotal: row.dish.price * row.quantity, vegType: row.dish.veg_type,
      jainFriendly: row.dish.jain_friendly, allergens: row.dish.allergens,
      isOpen: row.restaurant.is_open, etaMinutes: row.etaMinutes,
    })),
    rules,
    validation: { allowed: check.allowed && independent.safe, reasons: [...check.reasons, ...independent.violations],
      needsHighValueAcknowledgement: check.needsHighValueAcknowledgement },
  };
}

export async function previewOrder(
  userId: string,
  request: RequestedRules & { acknowledgeHighValue?: boolean } = {},
  options: { createHighValueChallenge?: boolean } = {},
) {
  const profile = await getUserFoodProfile(userId);
  const cart = await getOrCreateCart(userId);
  const rules = mergeRules(cart.rules, request);
  const rows = await loadCartRows(cart.id, profile);

  const { check, independent } = checkCart(profile, rows, rules);
  if (!check.allowed) return { allowed: false, reasons: check.reasons, total: check.total };
  if (!independent.safe) {
    console.error("Independent cart safety check rejected preview:", independent.violations);
    return { allowed: false, reasons: ["Independent food-safety check failed."], total: check.total };
  }
  if (!profile.delivery_address || profile.delivery_lat === null || profile.delivery_lng === null) {
    return {
      allowed: false,
      reasons: ["Add a delivery address and map coordinates in your profile before previewing an order."],
      total: check.total,
    };
  }
  if (rows.some((row) => row.etaMinutes === null)) {
    return { allowed: false, reasons: ["Delivery ETA is unavailable for one or more cart items."], total: check.total };
  }

  const cartVersion = await persistRules(userId, cart.id, cart.version, rules);

  const etaMinutes = Math.max(...rows.map((row) => row.etaMinutes ?? 0));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  if (check.needsHighValueAcknowledgement && request.acknowledgeHighValue !== true) {
    let acknowledgementId: string | null = null;
    if (options.createHighValueChallenge === true) {
      acknowledgementId = randomUUID();
      const { error: challengeError } = await adminSupabase.from("order_confirmations").insert({
        id: acknowledgementId,
        user_id: userId,
        cart_id: cart.id,
        cart_version: cartVersion,
        total: check.total,
        rules_hash: rulesFingerprint(rules, profile),
        rules_snapshot: rules,
        profile_snapshot: profileSnapshot(profile),
        eta_minutes: etaMinutes,
        high_value_acknowledged: false,
        expires_at: expiresAt,
      });
      if (challengeError) {
        console.error("High-value acknowledgement challenge failed:", { code: challengeError.code, message: challengeError.message });
        throw new OrderServiceError("Could not prepare the high-value acknowledgement.", "ACKNOWLEDGEMENT_CREATE_FAILED");
      }
    }
    return {
      allowed: true,
      requiresHighValueAcknowledgement: true,
      acknowledgementId,
      confirmationId: null,
      expiresAt,
      total: check.total,
      etaMinutes,
      warning: "This order exceeds ₹2,000. Review the exact total and explicitly acknowledge it before a final confirmation can be issued.",
      items: rows.map((row) => ({ dishId: row.dish.id, name: row.dish.name, quantity: row.quantity })),
    };
  }

  const confirmationId = randomUUID();
  const { error } = await adminSupabase.from("order_confirmations").insert({
    id: confirmationId,
    user_id: userId,
    cart_id: cart.id,
    cart_version: cartVersion,
    total: check.total,
    rules_hash: rulesFingerprint(rules, profile),
    rules_snapshot: rules,
    profile_snapshot: profileSnapshot(profile),
    eta_minutes: etaMinutes,
    high_value_acknowledged: request.acknowledgeHighValue === true,
    expires_at: expiresAt,
  });
  if (error) {
    console.error("MCP confirmation creation failed:", { code: error.code, message: error.message });
    throw new OrderServiceError("Could not prepare order confirmation.", "CONFIRMATION_CREATE_FAILED");
  }

  return {
    allowed: true,
    requiresHighValueAcknowledgement: false,
    confirmationId,
    expiresAt,
    total: check.total,
    etaMinutes,
    items: rows.map((row) => ({ dishId: row.dish.id, name: row.dish.name, quantity: row.quantity })),
    confirmationMessage: "Review the order details. Call place_order only after the user explicitly confirms.",
  };
}

export async function acknowledgeHighValueOrder(userId: string, acknowledgementId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(acknowledgementId)) {
    throw new OrderServiceError("High-value acknowledgement is invalid.", "INVALID_ACKNOWLEDGEMENT");
  }
  const { data, error } = await adminSupabase.rpc("acknowledge_high_value_confirmation", {
    p_user_id: userId,
    p_acknowledgement_id: acknowledgementId,
  });
  if (error) {
    if (error.code === "40001") {
      throw new OrderServiceError("The cart or profile changed after preview. Please preview the order again.", "ACKNOWLEDGEMENT_STALE");
    }
    console.error("High-value acknowledgement failed:", { code: error.code, message: error.message });
    throw new OrderServiceError("Could not acknowledge this order. Preview it again.", "ACKNOWLEDGEMENT_FAILED");
  }
  return data;
}

export async function placeOrder(userId: string, confirmationId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(confirmationId)) {
    throw new OrderServiceError("Confirmation ID is invalid.", "INVALID_CONFIRMATION");
  }

  const profile = await getUserFoodProfile(userId);
  const cart = await getOrCreateCart(userId);
  const rules = effectiveRules(cart.rules);
  const rows = await loadCartRows(cart.id, profile);
  const { check, independent } = checkCart(profile, rows, rules);

  if (!check.allowed) throw new OrderServiceError(check.reasons.join(" "), "ORDER_CONTRACT_REJECTED");
  if (!independent.safe) {
    console.error("Independent cart safety check rejected placement:", independent.violations);
    throw new OrderServiceError("The cart failed an independent food-safety check.", "INDEPENDENT_SAFETY_REJECTED");
  }
  if (!profile.delivery_address || profile.delivery_lat === null || profile.delivery_lng === null) {
    throw new OrderServiceError("A verified delivery address and coordinates are required.", "DELIVERY_LOCATION_REQUIRED");
  }
  if (rows.some((row) => row.etaMinutes === null)) {
    throw new OrderServiceError("Delivery ETA could not be calculated.", "ETA_UNAVAILABLE");
  }
  const etaMinutes = Math.max(...rows.map((row) => row.etaMinutes ?? 0));
  const { data, error } = await adminSupabase.rpc("place_order_with_confirmation", {
    p_user_id: userId,
    p_confirmation_id: confirmationId,
    p_rules_hash: rulesFingerprint(rules, profile),
    p_delivery_address: profile.delivery_address,
    p_eta_minutes: etaMinutes,
  });
  if (error) {
    console.error("Atomic order placement failed:", { code: error.code, message: error.message });
    throw new OrderServiceError(error.message || "Order placement failed.", "ORDER_PLACEMENT_FAILED");
  }
  return data;
}

export async function trackOrder(userId: string, orderId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    throw new OrderServiceError("Order ID is invalid.", "INVALID_ORDER_ID");
  }
  const { error: simulatorError } = await adminSupabase.rpc("advance_order_status", { p_user_id: userId, p_order_id: orderId });
  if (simulatorError) {
    console.error("Order lifecycle simulator failed:", { code: simulatorError.code, message: simulatorError.message });
    throw new OrderServiceError("Could not advance or retrieve order status.", "ORDER_SIMULATOR_FAILED");
  }
  const { data, error } = await adminSupabase.from("orders")
    .select("id, status, total, delivery_address, eta_minutes, created_at, cancelled_at, order_items(dish_id, restaurant_id, dish_name, veg_type, allergens, unit_price, quantity)")
    .eq("id", orderId).eq("user_id", userId).maybeSingle();
  if (error) {
    console.error("MCP order tracking failed:", { code: error.code, message: error.message });
    throw new OrderServiceError("Could not retrieve order status.", "ORDER_TRACK_FAILED");
  }
  if (!data) throw new OrderServiceError("Order not found.", "ORDER_NOT_FOUND");
  return data;
}

export async function cancelOrder(userId: string, orderId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    throw new OrderServiceError("Order ID is invalid.", "INVALID_ORDER_ID");
  }
  const { data, error } = await adminSupabase.rpc("cancel_my_order", {
    p_user_id: userId,
    p_order_id: orderId,
  });
  if (error) {
    console.error("MCP order cancellation failed:", { code: error.code, message: error.message });
    throw new OrderServiceError("Could not cancel this order.", "ORDER_CANCEL_FAILED");
  }
  if (data !== true) {
    throw new OrderServiceError("Only an order that has not started preparation can be cancelled.", "ORDER_NOT_CANCELLABLE");
  }
  return { orderId, status: "cancelled" };
}
