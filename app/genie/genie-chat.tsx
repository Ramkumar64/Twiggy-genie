"use client";

import { FormEvent, useRef, useState } from "react";

type ChatMessage = { role: "user" | "assistant"; content: string };
type Activity = { name: string; status: string };
type CartView = { cartId: string; itemCount: number; total: number; items: Array<{ dishId: string; name: string; quantity: number; unitPrice: number; lineTotal: number; allergens: string[]; etaMinutes: number | null }>; validation?: { allowed: boolean; reasons: string[] } };

export default function GenieChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [activities, setActivities] = useState<Activity[]>([]);
  const [cartView, setCartView] = useState<CartView | null>(null);
  const [busy, setBusy] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    confirmationId?: string;
    acknowledgementId?: string;
    requiresHighValueAcknowledgement?: boolean;
    total?: number;
    etaMinutes?: number;
    items?: Array<{ dishId: string; name: string; quantity: number }>;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    setNotice("");
    setActivities([]);
    setPendingConfirmation(null);
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setBusy(true);
    setStreamingText("");

    try {
      const response = await fetch("/api/genie", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next }),
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        setNotice(data.error || "Genie request failed.");
        setBusy(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let answer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const event of events) {
          const line = event.split("\n").find((entry) => entry.startsWith("data: "));
          if (!line) continue;
          const payload = JSON.parse(line.slice(6));

          if (payload.type === "tool_start") {
            setActivities((current) => [...current, { name: payload.name, status: "Running" }]);
          } else if (payload.type === "tool_result") {
            setActivities((current) => {
              const copy = [...current];
              const index = copy.findIndex((item) => item.name === payload.name && item.status === "Running");
              if (index >= 0) copy[index] = { ...copy[index], status: payload.result?.error ? "Blocked" : "Done" };
              return copy;
            });
            const result = payload.result;
            if (payload.name === "view_cart" && result && Array.isArray(result.items)) {
              setCartView(result as CartView);
            }
            if (result?.confirmationId) {
              setPendingConfirmation({
                confirmationId: result.confirmationId,
                total: result.total,
                etaMinutes: result.etaMinutes,
                items: result.items,
              });
            } else if (result?.requiresHighValueAcknowledgement) {
              setPendingConfirmation({
                acknowledgementId: result.acknowledgementId ?? undefined,
                requiresHighValueAcknowledgement: true,
                total: result.total,
                etaMinutes: result.etaMinutes,
                items: result.items,
              });
            }
          } else if (payload.type === "message_delta") {
            answer += payload.text;
            setStreamingText(answer);
          } else if (payload.type === "error") {
            setNotice(payload.message);
          }
        }
      }

      if (answer) setMessages((current) => [...current, { role: "assistant", content: answer }]);
      setStreamingText("");
    } catch {
      setNotice("Could not connect to Genie. Please try again.");
    } finally {
      setBusy(false);
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }

  async function acknowledgeHighValue() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const acknowledgementId = pendingConfirmation?.acknowledgementId;
      if (!acknowledgementId) {
        setNotice("This preview is no longer available. Please preview the order again.");
        return;
      }
      const response = await fetch("/api/genie/acknowledge-high-value", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgementId }),
      });
      const result = await response.json();
      const confirmation = result.confirmation;
      if (!response.ok || !result.success || !confirmation?.confirmationId) {
        setNotice(result.error || "High-value acknowledgement failed. Preview the order again.");
      } else {
        setPendingConfirmation((current) => current ? {
          ...current,
          confirmationId: confirmation.confirmationId,
          requiresHighValueAcknowledgement: false,
          total: confirmation.total,
          etaMinutes: confirmation.etaMinutes,
        } : null);
        setNotice("Acknowledgement recorded. Review the total and confirm the order separately.");
      }
    } catch {
      setNotice("Could not acknowledge this order.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmOrder() {
    if (!pendingConfirmation?.confirmationId || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/genie/confirm-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmationId: pendingConfirmation.confirmationId }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        setNotice(result.error || "Order could not be placed. Preview again.");
      } else {
        const order = result.order;
        setMessages((current) => [...current, {
          role: "assistant",
          content: `Order placed successfully. Order ID: ${order.orderId}. Total: ₹${order.total}. Estimated delivery: ${order.etaMinutes} minutes.`,
        }]);
        setPendingConfirmation(null);
        setCartView((current) => current ? { ...current, itemCount: 0, total: 0, items: [] } : current);
      }
    } catch {
      setNotice("Could not place the order. Please preview again.");
    } finally {
      setBusy(false);
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }

  return (
    <div className="genie-layout">
      <div className="genie-conversation">
        {messages.length === 0 && (
          <div className="genie-welcome">
            <div className="genie-mark">✳</div>
            <h2>What are you craving?</h2>
            <p>Tell Genie your food preferences, budget and delivery time. It checks every item before it can enter your cart.</p>
            <div className="genie-suggestions">
              <button type="button" onClick={() => setDraft("Find open South Indian restaurants in Chennai.")}>Find South Indian food</button>
              <button type="button" onClick={() => setDraft("Show me vegetarian dishes with no peanuts under ₹300.")}>Vegetarian, no peanuts</button>
              <button type="button" onClick={() => setDraft("Build a dinner cart that arrives within 40 minutes.")}>Dinner under 40 minutes</button>
            </div>
          </div>
        )}

        {messages.map((message, index) => (
          <div className={`genie-message ${message.role}`} key={index}>
            <span>{message.role === "user" ? "You" : "Genie"}</span>
            <p>{message.content}</p>
          </div>
        ))}
        {streamingText && (
          <div className="genie-message assistant">
            <span>Genie</span><p>{streamingText}</p>
          </div>
        )}

        {activities.length > 0 && (
          <div className="genie-activities">
            {activities.map((activity, index) => (
              <div key={`${activity.name}-${index}`}>
                <span>{activity.name.replaceAll("_", " ")}</span><strong>{activity.status}</strong>
              </div>
            ))}
          </div>
        )}

        {pendingConfirmation && (
          <div className="genie-confirmation">
            <strong>Order review</strong>
            <p>Total: {pendingConfirmation.total === undefined ? "Check preview" : `₹${pendingConfirmation.total}`}</p>
            {pendingConfirmation.etaMinutes !== undefined && <p>Estimated delivery: {pendingConfirmation.etaMinutes} minutes</p>}
            {pendingConfirmation.items && (
              <ul className="genie-order-items">
                {pendingConfirmation.items.map((item) => (
                  <li key={item.dishId}>{item.quantity} × {item.name}</li>
                ))}
              </ul>
            )}
            {pendingConfirmation.requiresHighValueAcknowledgement ? (
              <>
                <p>This order is above ₹2,000. Review the cart total before proceeding.</p>
                <button type="button" onClick={acknowledgeHighValue} disabled={busy || !pendingConfirmation.acknowledgementId}>I explicitly acknowledge this high-value order</button>
              </>
            ) : (
              <>
                <p>By confirming, you authorize this order to be placed.</p>
                <button type="button" onClick={confirmOrder} disabled={busy}>Confirm and place order</button>
              </>
            )}
          </div>
        )}

        {notice && <p className="notice">{notice}</p>}
        <div ref={bottomRef} />
      </div>

      <aside className="genie-cart-panel" aria-live="polite">
        <div className="genie-cart-heading"><strong>Your live cart</strong><span>{cartView?.itemCount ?? 0} items</span></div>
        {!cartView || cartView.items.length === 0 ? (
          <p className="genie-cart-empty">Your cart is empty. Ask Genie to find something to eat.</p>
        ) : (
          <>
            <ul className="genie-cart-list">
              {cartView.items.map((item) => (
                <li key={item.dishId}>
                  <div><strong>{item.quantity} × {item.name}</strong><small>₹{item.unitPrice} each</small></div>
                  <b>₹{item.lineTotal}</b>
                </li>
              ))}
            </ul>
            <div className="genie-cart-total"><span>Cart total</span><strong>₹{cartView.total}</strong></div>
            {cartView.validation && !cartView.validation.allowed && <p className="genie-cart-warning">{cartView.validation.reasons.join(" ")}</p>}
          </>
        )}
      </aside>

      <form className="genie-composer" onSubmit={sendMessage}>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ask Genie to find food or build your cart..."
          rows={2}
          maxLength={2000}
          disabled={busy}
        />
        <button type="submit" disabled={busy || !draft.trim()}>{busy ? "Working..." : "Send"}</button>
      </form>
      <p className="genie-disclaimer">Genie never places an order from chat text alone. A separate confirmation is required. ETA is an estimate, not live traffic routing.</p>
    </div>
  );
}
