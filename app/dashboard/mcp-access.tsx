"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createMcpToken,
  revokeMcpToken,
  type McpTokenSummary,
} from "./token-actions";

function formatUtc(value: string) {
  return new Date(value).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

export default function McpAccess({
  initialTokens,
}: {
  initialTokens: McpTokenSummary[];
}) {
  const router = useRouter();
  const [tokens, setTokens] = useState(initialTokens);
  const [rawToken, setRawToken] = useState("");
  const [message, setMessage] = useState("");
  const [label, setLabel] = useState("My AI assistant");
  const [days, setDays] = useState("30");
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); }, []);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setRawToken("");

    const formData = new FormData();
    formData.set("label", label);
    formData.set("days", days);

    startTransition(async () => {
      const result = await createMcpToken(formData);

      if (!result.success) {
        setMessage(result.error);
        return;
      }

      setRawToken(result.token);
      setMessage("Token created. Copy it now; it will not be shown again.");
      router.refresh();
    });
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(rawToken);
      setMessage("Token copied. Store it somewhere safe.");
    } catch {
      setMessage("Copy failed. Select and copy the token manually.");
    }
  }

  async function handleRevoke(id: string) {
    if (!window.confirm("Revoke this MCP token? Connected clients will stop working.")) {
      return;
    }

    startTransition(async () => {
      const result = await revokeMcpToken(id);

      if (!result.success) {
        setMessage(result.error ?? "Could not revoke token.");
        return;
      }

      setTokens((current) =>
        current.map((token) =>
          token.id === id
            ? { ...token, revoked_at: new Date().toISOString() }
            : token
        )
      );
      setRawToken("");
      setMessage("Token revoked.");
      router.refresh();
    });
  }

  return (
    <section className="profile-card mcp-access">
      <h2>MCP Access</h2>
      <p className="profile-footnote">
        Create a secure token to connect an AI assistant to Twiggy Genie.
        Each token is shown only once.
      </p>

      <form onSubmit={handleCreate} className="mcp-token-form">
        <label>
          Token label
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            minLength={1}
            maxLength={80}
            required
          />
        </label>

        <label>
          Expires in
          <select value={days} onChange={(event) => setDays(event.target.value)}>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="60">60 days</option>
            <option value="90">90 days</option>
          </select>
        </label>

        <button className="signout-button" type="submit" disabled={pending}>
          {pending ? "Creating..." : "Create MCP token"}
        </button>
      </form>

      {message && <p className="notice">{message}</p>}

      {rawToken && (
        <div className="notice">
          <strong>Your new token — copy it now</strong>
          <p className="mcp-token-value">{rawToken}</p>
          <button type="button" onClick={handleCopy} className="signout-button">
            Copy token
          </button>
          <button
            type="button"
            onClick={() => setRawToken("")}
            className="signout-button"
          >
            Hide token
          </button>
        </div>
      )}

      <h3>Your tokens</h3>
      {tokens.length === 0 ? (
        <p className="profile-footnote">No tokens created yet.</p>
      ) : (
        <div className="mcp-token-list">
          {tokens.map((token) => {
            const expired = now !== null && Date.parse(token.expires_at) <= now;
            const inactive = Boolean(token.revoked_at) || expired;

            return (
              <div className="profile-row" key={token.id}>
                <div>
                  <strong>{token.label}</strong>
                  <p className="profile-footnote">
                    Expires: {formatUtc(token.expires_at)}
                  </p>
                  <p className="profile-footnote">
                    {token.revoked_at
                      ? "Revoked"
                      : expired
                        ? "Expired"
                        : "Active"}
                    {token.last_used_at
                      ? ` · Last used ${formatUtc(token.last_used_at)}`
                      : ""}
                  </p>
                </div>
                {!inactive && (
                  <button
                    type="button"
                    className="signout-button"
                    disabled={pending}
                    onClick={() => handleRevoke(token.id)}
                  >
                    Revoke
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

