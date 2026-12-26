"use client";

import { useState } from "react";

type Authorization = { ref: string } | { token: string };

export function PaymentStatus({ authorization }: { authorization: Authorization }) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");

  async function check() {
    setChecking(true);
    setMessage("");
    try {
      const response = await fetch("/quote-check/return/status", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        referrerPolicy: "no-referrer", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(authorization),
      });
      if (response.ok && (await response.json()).paid === true) {
        window.location.reload();
        return;
      }
      setMessage(response.status === 403
        ? "Reopen your original private report link to check payment."
        : "We couldn't confirm payment yet. If you paid, please don't pay again. Check back shortly.");
    } catch {
      setMessage("Payment status is temporarily unavailable. Please try again later.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="site-card print:hidden">
      <button type="button" disabled={checking} onClick={check} className="site-button-secondary disabled:opacity-60">
        {checking ? "Checking payment…" : "Check payment status"}
      </button>
      <p role="status" className="mt-2 text-sm text-[#506573]">{message || "This check won’t start a new payment."}</p>
    </section>
  );
}
