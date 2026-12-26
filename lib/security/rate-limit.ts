import { adminSupabase } from "@/lib/supabase/admin";

export async function enforceUserRateLimit(
  userId: string,
  limit = 60,
  windowSeconds = 60,
): Promise<Response | null> {
  const { data, error } = await adminSupabase.rpc("consume_mcp_rate_limit", {
    p_user_id: userId,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    console.error("User rate-limit check failed:", { code: error.code, message: error.message });
    return new Response("Service is temporarily unavailable.", { status: 503 });
  }

  const result = Array.isArray(data) ? data[0] : data;
  if (!result || typeof result.allowed !== "boolean") {
    return new Response("Rate-limit check returned an invalid result.", { status: 503 });
  }

  if (!result.allowed) {
    return new Response("Request rate limit exceeded. Retry after the current window.", {
      status: 429,
      headers: { "Retry-After": String(result.retry_after_seconds ?? windowSeconds) },
    });
  }

  return null;
}
