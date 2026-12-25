"use server";

import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";

export type TokenActionResult =
  | { success: true; token: string; expiresAt: string }
  | { success: false; error: string };

export async function createMcpToken(
  formData: FormData
): Promise<TokenActionResult> {
  const label = String(formData.get("label") ?? "").trim();
  const days = Number(formData.get("days") ?? 30);

  if (label.length < 1 || label.length > 80) {
    return { success: false, error: "Label must be 1–80 characters." };
  }

  if (!Number.isInteger(days) || days < 1 || days > 90) {
    return { success: false, error: "Expiry must be between 1 and 90 days." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, error: "Your session has expired. Sign in again." };
  }

  const token = `tg_live_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const { error } = await supabase.rpc("create_mcp_token", {
    p_token_hash: tokenHash,
    p_label: label,
    p_expires_at: expiresAt.toISOString(),
  });

  if (error) {
    return { success: false, error: "Could not create the MCP token." };
  }

  return {
    success: true,
    token,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function revokeMcpToken(
  tokenId: string
): Promise<{ success: boolean; error?: string }> {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      tokenId
    )
  ) {
    return { success: false, error: "Invalid token ID." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, error: "Your session has expired. Sign in again." };
  }

  const { data, error } = await supabase.rpc("revoke_my_mcp_token", {
    p_token_id: tokenId,
  });

  if (error || data !== true) {
    return {
      success: false,
      error: "Token could not be revoked. It may already be revoked.",
    };
  }

  return { success: true };
}

export type McpTokenSummary = {
  id: string;
  label: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};

export async function listMcpTokens(): Promise<McpTokenSummary[]> {
  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) return [];

  const { data, error } = await supabase.rpc("list_my_mcp_tokens");

  if (error || !data) return [];

  return data as McpTokenSummary[];
}
