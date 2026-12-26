import { createHash } from "node:crypto";
import { adminSupabase } from "@/lib/supabase/admin";
import {
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
  type AuthInfo,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";

const verifier: OAuthTokenVerifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    if (!token.startsWith("tg_live_") || token.length > 200) {
      throw new OAuthError(
        OAuthErrorCode.InvalidToken,
        "Invalid access token."
      );
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");

    const { data, error } = await adminSupabase.rpc("resolve_mcp_token", {
      p_token_hash: tokenHash,
    });

    if (error) {
      throw new OAuthError(
        "server_error",
        "Token verification is temporarily unavailable."
      );
    }

    const row = data?.[0];

    if (!row?.user_id || !row?.expires_at) {
      throw new OAuthError(
        OAuthErrorCode.InvalidToken,
        "Invalid, expired, or revoked access token."
      );
    }

    const expiresAt = Math.floor(
      new Date(row.expires_at).getTime() / 1000
    );

    if (!Number.isFinite(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
      throw new OAuthError(
        OAuthErrorCode.InvalidToken,
        "Expired access token."
      );
    }

    return {
      token,
      clientId: "twiggy-genie",
      scopes: ["mcp"],
      expiresAt,
      extra: {
        userId: row.user_id,
      },
    };
  },
};

export const requireMcpAuth = requireBearerAuth({
  verifier,
  requiredScopes: ["mcp"],
});
