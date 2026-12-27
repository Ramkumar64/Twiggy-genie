import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { adminSupabase } from "@/lib/supabase/admin";

const allergens = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;
const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const inputSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.enum(allergens)).max(7),
  city: z.enum(cities),
  budget: z.number().int().positive().max(100000).optional(),
}).strict();

const evaluationLocations: Record<(typeof cities)[number], { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9680135, lng: 77.587095 },
  Chennai: { lat: 13.0689295, lng: 80.2746715 },
  Delhi: { lat: 28.622484, lng: 77.214566 },
  Hyderabad: { lat: 17.3892275, lng: 78.4803605 },
  Mumbai: { lat: 19.058968, lng: 72.878222 },
  Pune: { lat: 18.51159, lng: 73.874473 },
};

export async function POST(request: Request) {
  const rawBody = await request.text().catch(() => "");
  if (rawBody.length > 8_000) return Response.json({ error: "Request body is too large." }, { status: 413 });

  let body: unknown;
  try { body = JSON.parse(rawBody); }
  catch { return Response.json({ error: "Expected a JSON profile." }, { status: 400 }); }

  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Profile must include a supported diet, allergens array and city; budget must be a positive integer." }, { status: 400 });
  }

  const serviceKey = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return Response.json({ error: "Server Supabase configuration is missing." }, { status: 503 });
  }

  const ip = request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const ipHash = createHmac("sha256", serviceKey).update(ip).digest("hex");
  const { data: allowed, error: rateLimitError } = await adminSupabase.rpc("consume_eval_token_rate_limit", {
    p_ip_hash: ipHash,
    p_limit: 100,
    p_window_seconds: 3600,
  });
  if (rateLimitError) {
    console.error("Eval token rate limit unavailable:", {
      name: rateLimitError.name,
      code: rateLimitError.code ?? null,
      message: rateLimitError.message ?? String(rateLimitError),
      details: rateLimitError.details ?? null,
      hint: rateLimitError.hint ?? null,
    });
    return Response.json({ error: "Evaluation token provisioning is temporarily unavailable." }, { status: 503 });
  }
  if (allowed !== true) {
    return Response.json({ error: "Evaluation token limit reached. Try again after the rate-limit window." }, {
      status: 429,
      headers: { "Retry-After": "3600" },
    });
  }

  const email = `twiggy-eval-${randomUUID()}@example.com`;
  const password = randomBytes(32).toString("base64url");
  const { data: created, error: createError } = await adminSupabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: "Twiggy Hackathon Evaluation" },
  });
  if (createError || !created.user) {
    console.error("Eval user creation failed:", { message: createError?.message });
    return Response.json({ error: "Could not provision an evaluation user." }, { status: 500 });
  }

  const userId = created.user.id;
  const location = evaluationLocations[parsed.data.city];
  const { error: profileError } = await adminSupabase.rpc("provision_eval_profile", {
    p_user_id: userId,
    p_city: parsed.data.city,
    p_diet: parsed.data.diet,
    p_allergens: parsed.data.allergens,
    p_budget: parsed.data.budget ?? 500,
    p_delivery_address: `Synthetic evaluation location, ${parsed.data.city}`,
    p_delivery_lat: location.lat,
    p_delivery_lng: location.lng,
  });

  if (profileError) {
    console.error("Eval profile provisioning failed:", { code: profileError.code, message: profileError.message });
    await adminSupabase.auth.admin.deleteUser(userId);
    return Response.json({ error: "Could not provision the evaluation profile." }, { status: 500 });
  }

  const token = `tg_live_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  const { error: tokenError } = await adminSupabase.rpc("create_eval_mcp_token", {
    p_user_id: userId,
    p_token_hash: tokenHash,
    p_label: "hackathon-eval",
    p_expires_at: expiresAt,
  });
  if (tokenError) {
    console.error("Eval MCP token provisioning failed:", { code: tokenError.code, message: tokenError.message });
    await adminSupabase.auth.admin.deleteUser(userId);
    return Response.json({ error: "Could not create the evaluation token." }, { status: 500 });
  }

  return Response.json({ token }, {
    status: 201,
    headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" },
  });
}
