import "server-only";

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Prefer the configured SUPABASE_SERVICE_KEY, while retaining the legacy
// SUPABASE_SERVICE_ROLE_KEY name for existing environments.
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceRoleKey) {
  throw new Error("Server Supabase configuration is missing.");
}

/**
 * Trusted server-only client. Every query using this client must explicitly
 * scope profile and user-owned records to the authenticated user ID.
 */
export const adminSupabase = createClient(url, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
});
