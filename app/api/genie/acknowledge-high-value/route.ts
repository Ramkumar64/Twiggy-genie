import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { acknowledgeHighValueOrder, OrderServiceError } from "@/lib/orders/service";
import { enforceUserRateLimit } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Sign in to acknowledge this order." }, { status: 401 });
  const rateLimitResponse = await enforceUserRateLimit(user.id, 20, 60);
  if (rateLimitResponse) return rateLimitResponse;

  const body = await request.json().catch(() => null);
  const parsed = z.object({ acknowledgementId: z.string().uuid() }).safeParse(body);
  if (!parsed.success) return Response.json({ error: "A valid high-value preview is required." }, { status: 400 });

  try {
    const confirmation = await acknowledgeHighValueOrder(user.id, parsed.data.acknowledgementId);
    return Response.json({ success: true, confirmation });
  } catch (caught) {
    const message = caught instanceof OrderServiceError ? caught.message : "Could not acknowledge high-value confirmation.";
    return Response.json({ error: message }, { status: 409 });
  }
}
