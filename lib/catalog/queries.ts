import { adminSupabase } from "@/lib/supabase/admin";

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export type FoodProfile = {
  city: SupportedCity;
  diet: string | null;
  allergens: unknown;
  budget: number | null;
  delivery_address: string | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
};

export type RestaurantSummary = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

export type DishSummary = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

export class CatalogError extends Error {
  constructor(message: string, readonly code = "CATALOG_ERROR") {
    super(message);
    this.name = "CatalogError";
  }
}

function isSupportedCity(city: unknown): city is SupportedCity {
  return typeof city === "string" &&
    (SUPPORTED_CITIES as readonly string[]).includes(city);
}

export async function getUserFoodProfile(userId: string): Promise<FoodProfile> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw new CatalogError("Authenticated user identity is invalid.", "INVALID_USER");
  }

  const { data, error } = await adminSupabase
    .from("profiles")
    .select("city, diet, allergens, budget, delivery_address, delivery_lat, delivery_lng")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("MCP profile lookup failed:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    throw new CatalogError(
      `Could not load the authenticated user's food profile (database code: ${error.code || "unknown"}).`,
      "PROFILE_QUERY_FAILED",
    );
  }

  if (!data) {
    throw new CatalogError(
      "No food profile exists for the authenticated user.",
      "PROFILE_NOT_FOUND",
    );
  }

  if (!isSupportedCity(data.city)) {
    throw new CatalogError("The saved profile city is unsupported.", "INVALID_PROFILE_CITY");
  }
  if (data.diet !== null && !["veg", "jain", "eggetarian", "nonveg"].includes(data.diet)) {
    throw new CatalogError("The saved diet preference is invalid.", "INVALID_PROFILE_DIET");
  }
  const supportedAllergens = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"];
  if (!Array.isArray(data.allergens) ||
      !data.allergens.every((item: unknown) => typeof item === "string" && supportedAllergens.includes(item))) {
    throw new CatalogError("The saved allergen preferences are invalid.", "INVALID_PROFILE_ALLERGENS");
  }
  if ((data.delivery_lat === null) !== (data.delivery_lng === null) ||
      (data.delivery_lat !== null && (!Number.isFinite(data.delivery_lat) || data.delivery_lat < -90 || data.delivery_lat > 90)) ||
      (data.delivery_lng !== null && (!Number.isFinite(data.delivery_lng) || data.delivery_lng < -180 || data.delivery_lng > 180))) {
    throw new CatalogError("The saved delivery coordinates are invalid.", "INVALID_DELIVERY_COORDINATES");
  }
  if (data.delivery_address !== null &&
      (typeof data.delivery_address !== "string" || data.delivery_address.trim().length < 5 || data.delivery_address.trim().length > 250)) {
    throw new CatalogError("The saved delivery address is invalid.", "INVALID_DELIVERY_ADDRESS");
  }
  if (data.budget !== null && (!Number.isSafeInteger(data.budget) || data.budget <= 0)) {
    throw new CatalogError("The saved budget is invalid.", "INVALID_PROFILE_BUDGET");
  }

  return {
    city: data.city,
    diet: data.diet,
    allergens: data.allergens,
    budget: data.budget,
    delivery_address: data.delivery_address,
    delivery_lat: data.delivery_lat,
    delivery_lng: data.delivery_lng,
  };
}

export async function searchRestaurantsForUser(
  userId: string,
  input: { city?: string; cuisine?: string; openOnly?: boolean; limit?: number },
): Promise<{ city: SupportedCity; restaurants: RestaurantSummary[] }> {
  const profile = await getUserFoodProfile(userId);
  const city = input.city ?? profile.city;

  if (!isSupportedCity(city)) {
    throw new CatalogError("Choose one of the supported cities.", "INVALID_CITY");
  }
  const limit = input.limit ?? 10;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new CatalogError("Limit must be between 1 and 20.", "INVALID_LIMIT");
  }

  let query = adminSupabase
    .from("restaurants")
    .select("id, name, city, cuisine, rating, open_hours, is_open, price_band")
    .eq("city", city);
  if (input.openOnly !== false) query = query.eq("is_open", true);
  if (input.cuisine) {
    const cuisine = input.cuisine.trim();
    if (cuisine.length > 60) throw new CatalogError("Cuisine filter is too long.", "INVALID_CUISINE");
    if (cuisine) query = query.ilike("cuisine", `%${cuisine.replace(/[%_]/g, "")}%`);
  }

  const { data, error } = await query.order("rating", { ascending: false }).limit(limit);
  if (error) {
    console.error("MCP restaurant search failed:", { code: error.code, message: error.message });
    throw new CatalogError("Restaurant search is temporarily unavailable.", "RESTAURANT_QUERY_FAILED");
  }
  return { city, restaurants: (data ?? []) as RestaurantSummary[] };
}

export async function getMenuForUser(
  userId: string,
  restaurantId: string,
): Promise<{ restaurant: RestaurantSummary; dishes: DishSummary[] }> {
  const profile = await getUserFoodProfile(userId);
  if (!/^R\d{3}$/.test(restaurantId)) {
    throw new CatalogError("Restaurant ID is invalid.", "INVALID_RESTAURANT_ID");
  }

  const { data: restaurant, error: restaurantError } = await adminSupabase
    .from("restaurants")
    .select("id, name, city, cuisine, rating, open_hours, is_open, price_band")
    .eq("id", restaurantId)
    .eq("city", profile.city)
    .maybeSingle();
  if (restaurantError) {
    console.error("MCP restaurant lookup failed:", { code: restaurantError.code, message: restaurantError.message });
    throw new CatalogError("Restaurant lookup is temporarily unavailable.", "RESTAURANT_QUERY_FAILED");
  }
  if (!restaurant) throw new CatalogError("Restaurant not found in your selected city.", "RESTAURANT_NOT_FOUND");

  const { data: dishes, error: dishesError } = await adminSupabase
    .from("dishes")
    .select("id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating")
    .eq("restaurant_id", restaurantId).order("rating", { ascending: false });
  if (dishesError) {
    console.error("MCP menu lookup failed:", { code: dishesError.code, message: dishesError.message });
    throw new CatalogError("Menu lookup is temporarily unavailable.", "MENU_QUERY_FAILED");
  }
  return { restaurant: restaurant as RestaurantSummary, dishes: (dishes ?? []) as DishSummary[] };
}
