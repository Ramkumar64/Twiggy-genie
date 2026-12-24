"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

function authError(code: string): never {
  redirect(`/login?error=${code}`);
}

export async function signUp(formData: FormData) {
  const displayName = String(formData.get("display_name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (displayName.length < 2 || displayName.length > 80) authError("invalid-name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) authError("invalid-email");
  if (password.length < 8 || password.length > 72) authError("invalid-password");

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!siteUrl) authError("configuration");

  const supabase = await createClient();

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: displayName },
      emailRedirectTo: `${siteUrl}/auth/confirm`,
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("already registered")) {
      authError("account-exists");
    }
    authError("signup-failed");
  }

  if (data.session) redirect("/dashboard");
  redirect("/login?message=check-email");
}

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
    authError("invalid-credentials");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) authError("invalid-credentials");
  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
