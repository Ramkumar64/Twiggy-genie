export const instant = false;

import { redirect } from "next/navigation";
import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/app/login/actions";
import McpAccess from "./mcp-access";
import DeliveryLocation from "./delivery-location";
import FoodPreferences from "./food-preferences";
import { listMcpTokens } from "./token-actions";

async function DashboardContent() {
  await io();
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  if (userError || !user) redirect("/login");

  const tokens = await listMcpTokens();
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("display_name, city, diet, allergens, budget, delivery_address, delivery_lat, delivery_lng")
    .eq("id", user.id)
    .maybeSingle();

  return (
    <main className="dashboard-shell">
      <header className="dashboard-header">
        <Link href="/" className="brand">
          <span className="brand-mark">T</span>
          <span>Twiggy <strong>Genie</strong></span>
        </Link>
        <form action={signOut}>
          <button className="signout-button" type="submit">Sign out</button>
        </form>
      </header>

      <section className="dashboard-content">
        <span className="eyebrow">YOUR PERSONAL FOOD SPACE</span>
        <h1>Hello, {profile?.display_name || "there"}!</h1>
        <p className="dashboard-intro">
          Your Twiggy Genie account is active. Set your food preferences and delivery location to get started.
        </p>

        {profileError ? (
          <p className="notice error">We couldn't load your profile. Please refresh.</p>
        ) : !profile ? (
          <p className="notice error">Your profile hasn't been created yet. Please contact support.</p>
        ) : (
          <>
            <div className="profile-card">
              <h2>Your profile</h2>
              <div className="profile-row"><span>City</span><strong>{profile.city}</strong></div>
              <div className="profile-row"><span>Diet preference</span><strong>{profile.diet ?? "Not selected yet"}</strong></div>
              <div className="profile-row">
                <span>Allergens</span>
                <strong>{profile.allergens.length ? profile.allergens.join(", ") : "None saved yet"}</strong>
              </div>
              <div className="profile-row"><span>Default budget</span><strong>{profile.budget ? `₹${profile.budget}` : "Not set"}</strong></div>
              <p className="profile-footnote">Saved dietary preferences are enforced by the deterministic order contract.</p>
            </div>
            <FoodPreferences
              initialCity={profile.city}
              initialDiet={profile.diet}
              initialAllergens={profile.allergens}
              initialBudget={profile.budget}
            />
            <DeliveryLocation
              initialAddress={profile.delivery_address}
              initialLat={profile.delivery_lat}
              initialLng={profile.delivery_lng}
            />
          </>
        )}

        <McpAccess initialTokens={tokens} />

        <div className="coming-card">
          <span className="coming-icon">✳</span>
          <div>
            <h2>Your Genie is ready</h2>
            <p>Discover restaurants, build a cart, and preview food-safe orders in a guided chat.</p>
            <Link href="/genie" className="signout-button" style={{ display: "inline-flex", alignItems: "center", marginTop: 12, minHeight: 40 }}>
              Open Genie
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<main className="dashboard-shell">Loading your food space...</main>}>
      <DashboardContent />
    </Suspense>
  );
}
