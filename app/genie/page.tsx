export const instant = false;

import { redirect } from "next/navigation";
import { io } from "next/cache";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import GenieChat from "./genie-chat";

export default async function GeniePage() {
  await io();
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login");

  return (
    <main className="dashboard-shell genie-shell">
      <header className="dashboard-header">
        <Link href="/dashboard" className="brand">
          <span className="brand-mark">T</span>
          <span>Twiggy <strong>Genie</strong></span>
        </Link>
        <Link href="/dashboard" className="signout-button">Dashboard</Link>
      </header>
      <section className="dashboard-content genie-page-content">
        <span className="eyebrow">YOUR AI FOOD ASSISTANT</span>
        <h1>Meet Genie.</h1>
        <p className="dashboard-intro">A food-ordering assistant that interprets your intent while deterministic code enforces your rules.</p>
        <GenieChat />
      </section>
    </main>
  );
}
