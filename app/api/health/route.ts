import { createClient } from "@/lib/supabase/server";

export async function GET() {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("health_check");

    if (error || data?.status !== "ok" || data?.database !== "connected") {
      console.error("Database health check failed:", error?.code ?? "unexpected response");

      return Response.json(
        { status: "error", database: "disconnected" },
        { status: 503 }
      );
    }

    return Response.json({
      status: "ok",
      database: "connected",
    });
  } catch {
    return Response.json(
      { status: "error", database: "disconnected" },
      { status: 503 }
    );
  }
}
