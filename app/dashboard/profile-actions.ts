"use server";

import { createClient } from "@/lib/supabase/server";
import { adminSupabase } from "@/lib/supabase/admin";

export type DeliveryLocationResult = { success: true } | { success: false; error: string };

export async function saveDeliveryLocation(formData: FormData): Promise<DeliveryLocationResult> {
  const address = String(formData.get("delivery_address") ?? "").trim();
  const rawLat = formData.get("delivery_lat");
  const rawLng = formData.get("delivery_lng");
  if (typeof rawLat !== "string" || !rawLat.trim() || typeof rawLng !== "string" || !rawLng.trim()) {
    return { success: false, error: "Enter both latitude and longitude coordinates." };
  }
  const lat = Number(rawLat);
  const lng = Number(rawLng);

  if (address.length < 5 || address.length > 250) {
    return { success: false, error: "Enter a delivery address between 5 and 250 characters." };
  }
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { success: false, error: "Enter valid latitude and longitude coordinates." };
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Your session expired. Sign in again." };

  const { error } = await adminSupabase.rpc("save_delivery_location", {
    p_user_id: user.id,
    p_delivery_address: address,
    p_delivery_lat: lat,
    p_delivery_lng: lng,
  });

  if (error) {
    if (error.code === "55000") {
      return { success: false, error: "Finish your active cart before changing your delivery location. Your current cart has not been changed." };
    }
    console.error("Delivery location update failed:", { code: error.code, message: error.message });
    return { success: false, error: "Could not save your delivery location. Apply the latest Supabase commerce migration and try again." };
  }
  return { success: true };
}


export type FoodPreferencesResult = { success: true } | { success: false; error: string };

const supportedCities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const supportedDiets = ["veg", "jain", "eggetarian", "nonveg"] as const;
const supportedAllergens = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;

export async function saveFoodPreferences(formData: FormData): Promise<FoodPreferencesResult> {
  const city = String(formData.get("city") ?? "");
  const diet = String(formData.get("diet") ?? "");
  const rawBudget = String(formData.get("budget") ?? "");
  const allergens = formData.getAll("allergens");

  if (!(supportedCities as readonly string[]).includes(city)) {
    return { success: false, error: "Choose one of the supported cities." };
  }
  if (!(supportedDiets as readonly string[]).includes(diet)) {
    return { success: false, error: "Choose a supported dietary preference." };
  }
  if (!allergens.every((value) => typeof value === "string" &&
      (supportedAllergens as readonly string[]).includes(value))) {
    return { success: false, error: "The allergen selection is invalid." };
  }
  const uniqueAllergens = [...new Set(allergens as string[])];
  if (uniqueAllergens.length > supportedAllergens.length) {
    return { success: false, error: "Choose at most seven allergens." };
  }
  const budget = Number(rawBudget);
  if (!/^\d+$/.test(rawBudget) || !Number.isSafeInteger(budget) || budget < 1 || budget > 100000) {
    return { success: false, error: "Set a whole-number budget between ₹1 and ₹100,000." };
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Your session expired. Sign in again." };

  const { error } = await adminSupabase.rpc("save_food_preferences", {
    p_user_id: user.id,
    p_city: city,
    p_diet: diet,
    p_allergens: uniqueAllergens,
    p_budget: budget,
  });
  if (error) {
    if (error.code === "55000") {
      return { success: false, error: "Finish your active cart before changing food preferences. Your current cart has not been changed." };
    }
    console.error("Food preference update failed:", { code: error.code, message: error.message });
    return { success: false, error: "Could not save food preferences. Apply the latest Supabase migration and try again." };
  }
  return { success: true };
}
