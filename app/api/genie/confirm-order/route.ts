import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { placeOrder, OrderServiceError } from "@/lib/orders/service";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Sign in to confirm an order." }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = z.object({ confirmationId: z.string().uuid() }).safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid confirmation." }, { status: 400 });

  try {
    const order = await placeOrder(user.id, parsed.data.confirmationId);
    return Response.json({ success: true, order });
  } catch (caught) {
    const message = caught instanceof OrderServiceError ? caught.message : "Order confirmation failed.";
    return Response.json({ success: false, error: message }, { status: 409 });
  }
}
