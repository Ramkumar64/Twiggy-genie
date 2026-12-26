"use server";

import { createClient } from "@/lib/supabase/server";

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

  const { error } = await supabase.from("profiles").update({
    delivery_address: address,
    delivery_lat: lat,
    delivery_lng: lng,
  }).eq("id", user.id);

  if (error) {
    console.error("Delivery location update failed:", { code: error.code, message: error.message });
    return { success: false, error: "Could not save your delivery location. Apply the latest Supabase commerce migration and try again." };
  }
  return { success: true };
}
