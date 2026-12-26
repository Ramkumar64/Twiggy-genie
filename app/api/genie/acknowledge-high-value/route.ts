import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { previewOrder, OrderServiceError } from "@/lib/orders/service";
import { enforceUserRateLimit } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Sign in to acknowledge this order." }, { status: 401 });
  const rateLimitResponse = await enforceUserRateLimit(user.id, 20, 60);
  if (rateLimitResponse) return rateLimitResponse;

  const body = await request.json().catch(() => null);
  const parsed = z.object({ acknowledgeHighValue: z.literal(true) }).safeParse(body);
  if (!parsed.success) return Response.json({ error: "Explicit high-value acknowledgement is required." }, { status: 400 });

  try {
    const result = await previewOrder(user.id, { acknowledgeHighValue: true });
    return Response.json(result);
  } catch (caught) {
    const message = caught instanceof OrderServiceError ? caught.message : "Could not prepare high-value confirmation.";
    return Response.json({ error: message }, { status: 409 });
  }
}
