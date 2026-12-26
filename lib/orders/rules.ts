export const SUPPORTED_ALLERGENS = [
  "dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut",
] as const;

export const SUPPORTED_DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const HIGH_VALUE_ORDER_THRESHOLD = 2000;

export type UserRules = {
  diet: string | null;
  allergens: unknown;
  budget: number | null;
};

export type RequestedRules = {
  diet?: string;
  allergens?: unknown;
  budget?: number;
  maxEtaMinutes?: number;
};

export type OrderDish = {
  id: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: unknown;
  price: number;
};

export type OrderCartItem = {
  dish: OrderDish;
  quantity: number;
  restaurantIsOpen: boolean;
  etaMinutes: number | null;
};

export type OrderCheckResult =
  | {
      allowed: true;
      total: number;
      effectiveAllergens: string[];
      effectiveDiets: string[];
      effectiveBudget: number | null;
      maxEtaMinutes: number | null;
      needsHighValueAcknowledgement: boolean;
      reasons: [];
    }
  | {
      allowed: false;
      total: number;
      effectiveAllergens: string[];
      effectiveDiets: string[];
      effectiveBudget: number | null;
      maxEtaMinutes: number | null;
      needsHighValueAcknowledgement: boolean;
      reasons: string[];
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeStringList(value: unknown, allowed: readonly string[], label: string): {
  values: string[];
  errors: string[];
} {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    return { values: [], errors: [`${label} must be an array of strings.`] };
  }
  const values = [...new Set(value.map((item) => item.trim().toLowerCase()))];
  const invalid = values.filter((item) => !allowed.includes(item));
  return {
    values: values.filter((item) => allowed.includes(item)),
    errors: invalid.map((item) => `Unsupported ${label.toLowerCase()} value: ${item || "(empty)"}.`),
  };
}

function dietAllows(diet: string, dish: OrderDish): boolean {
  if (diet === "veg") return dish.veg_type === "veg";
  if (diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly === true;
  if (diet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  return true; // nonveg is not a restriction; stricter saved/requested diets still apply.
}

export function checkOrder(
  user: UserRules,
  cart: OrderCartItem[],
  requested: RequestedRules = {},
): OrderCheckResult {
  const reasons: string[] = [];

  const savedAllergens = normalizeStringList(user?.allergens, SUPPORTED_ALLERGENS, "Allergens");
  const requestedAllergens = requested.allergens === undefined
    ? { values: [] as string[], errors: [] as string[] }
    : normalizeStringList(requested.allergens, SUPPORTED_ALLERGENS, "Allergens");
  reasons.push(...savedAllergens.errors, ...requestedAllergens.errors);

  const diets: string[] = [];
  if (user?.diet !== null && user?.diet !== undefined) {
    if (typeof user.diet !== "string" || !SUPPORTED_DIETS.includes(user.diet as typeof SUPPORTED_DIETS[number])) {
      reasons.push("Saved diet preference is unsupported.");
    } else diets.push(user.diet);
  }
  if (requested.diet !== undefined) {
    if (typeof requested.diet !== "string" || !SUPPORTED_DIETS.includes(requested.diet as typeof SUPPORTED_DIETS[number])) {
      reasons.push("Requested diet preference is unsupported.");
    } else diets.push(requested.diet);
  }

  let budget: number | null = user?.budget ?? null;
  if (requested.budget !== undefined) {
    if (!Number.isSafeInteger(requested.budget) || requested.budget <= 0) {
      reasons.push("Requested budget must be a positive whole number of rupees.");
    } else budget = requested.budget;
  } else if (budget !== null && (!Number.isSafeInteger(budget) || budget <= 0)) {
    reasons.push("Saved budget is invalid.");
    budget = null;
  }

  const maxEtaMinutes = requested.maxEtaMinutes ?? null;
  if (maxEtaMinutes !== null && (!Number.isInteger(maxEtaMinutes) || maxEtaMinutes < 1 || maxEtaMinutes > 240)) {
    reasons.push("Maximum ETA must be between 1 and 240 minutes.");
  }

  if (!Array.isArray(cart) || cart.length === 0) {
    reasons.push("Your cart is empty.");
  }

  let total = 0;
  const allergens = [...new Set([...savedAllergens.values, ...requestedAllergens.values])];

  for (const [index, item] of (Array.isArray(cart) ? cart : []).entries()) {
    if (!isRecord(item) || !isRecord(item.dish)) {
      reasons.push(`Cart item ${index + 1} has invalid dish data.`);
      continue;
    }

    const dish = item.dish as unknown as OrderDish;
    if (typeof dish.id !== "string" || !dish.id) reasons.push(`Cart item ${index + 1} has no dish ID.`);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      reasons.push(`Quantity for ${dish.id || `item ${index + 1}`} must be between 1 and 20.`);
    }
    if (!Number.isSafeInteger(dish.price) || dish.price < 0) {
      reasons.push(`Price metadata for ${dish.id || `item ${index + 1}`} is invalid.`);
    } else if (Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 20) {
      total += dish.price * item.quantity;
    }

    if (item.restaurantIsOpen !== true) {
      reasons.push(`Restaurant for ${dish.id || `item ${index + 1}`} is closed or its status is unknown.`);
    }
    if (maxEtaMinutes !== null) {
      if (!Number.isInteger(item.etaMinutes) || (item.etaMinutes as number) < 0) {
        reasons.push(`ETA for ${dish.id || `item ${index + 1}`} is unavailable; cannot satisfy the requested time.`);
      } else if ((item.etaMinutes as number) > maxEtaMinutes) {
        reasons.push(`${dish.id} exceeds the requested maximum ETA.`);
      }
    }

    if (!["veg", "egg", "nonveg"].includes(dish.veg_type)) {
      reasons.push(`Diet metadata for ${dish.id || `item ${index + 1}`} is unknown.`);
    } else if (typeof dish.jain_friendly !== "boolean") {
      reasons.push(`Jain metadata for ${dish.id} is unknown.`);
    } else {
      for (const diet of diets) {
        if (!dietAllows(diet, dish)) {
          reasons.push(`${dish.id} does not satisfy the ${diet} diet restriction.`);
        }
      }
    }

    const dishAllergens = normalizeStringList(dish.allergens, SUPPORTED_ALLERGENS, `Allergens for ${dish.id || `item ${index + 1}`}`);
    reasons.push(...dishAllergens.errors);
    for (const allergen of allergens) {
      if (dishAllergens.values.includes(allergen)) {
        reasons.push(`${dish.id} contains the restricted allergen: ${allergen}.`);
      }
    }
  }

  if (!Number.isSafeInteger(total) || total < 0) reasons.push("Cart total is invalid.");
  if (budget !== null && total > budget) reasons.push(`Cart total ₹${total} exceeds the budget ₹${budget}.`);

  const uniqueReasons = [...new Set(reasons)];
  const base = {
    total,
    effectiveAllergens: allergens,
    effectiveDiets: diets,
    effectiveBudget: budget,
    maxEtaMinutes,
    needsHighValueAcknowledgement: total > HIGH_VALUE_ORDER_THRESHOLD,
  };

  if (uniqueReasons.length) return { allowed: false, ...base, reasons: uniqueReasons };
  return { allowed: true, ...base, reasons: [] };
}

/**
 * Independent read-only checker for use against raw catalog rows. This
 * intentionally re-evaluates safety instead of trusting checkOrder output.
 */
export function independentlyCheckCart(
  profile: UserRules,
  rows: Array<{ dish: OrderDish; quantity: number; is_open: boolean }>,
): { safe: boolean; violations: string[] } {
  const violations: string[] = [];
  const saved = Array.isArray(profile.allergens) ? profile.allergens : [];
  const blocked = new Set(saved.filter((x): x is string => typeof x === "string"));

  if (!Array.isArray(rows) || rows.length === 0) violations.push("Cart is empty.");
  let total = 0;

  for (const row of rows ?? []) {
    if (!row || !row.dish || row.is_open !== true) {
      violations.push("Restaurant availability could not be verified.");
      continue;
    }
    if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 20) {
      violations.push("Invalid quantity.");
    } else if (Number.isSafeInteger(row.dish.price) && row.dish.price >= 0) {
      total += row.dish.price * row.quantity;
    } else {
      violations.push("Invalid dish price metadata.");
    }
    if (!["veg", "egg", "nonveg"].includes(row.dish.veg_type)) {
      violations.push("Unknown diet classification.");
    }
    if (!Array.isArray(row.dish.allergens) ||
        row.dish.allergens.some((a) => !SUPPORTED_ALLERGENS.includes(a as typeof SUPPORTED_ALLERGENS[number]))) {
      violations.push("Unknown allergen metadata.");
    } else if (row.dish.allergens.some((a) => blocked.has(a))) {
      violations.push("Restricted allergen present.");
    }
    if (profile.diet === "veg" && row.dish.veg_type !== "veg") violations.push("Vegetarian restriction violated.");
    if (profile.diet === "jain" && (row.dish.veg_type !== "veg" || row.dish.jain_friendly !== true)) {
      violations.push("Jain restriction violated.");
    }
    if (profile.diet === "eggetarian" && !["veg", "egg"].includes(row.dish.veg_type)) {
      violations.push("Eggetarian restriction violated.");
    }
  }

  if (profile.budget !== null &&
      (!Number.isSafeInteger(profile.budget) || total > profile.budget)) {
    violations.push("Order budget exceeded or invalid.");
  }

  return { safe: violations.length === 0, violations: [...new Set(violations)] };
}
