"use client";
import { useState } from "react";

export function UnlockButton({ token, expectedCents, label = "Unlock Full Audit & Contractor Script" }: { token: string; expectedCents: number; label?: string }) {
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function startCheckout() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, expectedCents }),
      });
      const data = await res.json();
      if (res.ok && data.paid) return window.location.reload();
      if (!res.ok || !data.url) throw new Error(data.error || "Unable to create Stripe checkout session");
      window.location.href = data.url;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Checkout error");
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <button onClick={startCheckout} disabled={loading} className="w-full rounded-xl bg-amber-500 px-6 py-3.5 text-base font-extrabold text-slate-950 shadow hover:bg-amber-400 disabled:opacity-60 sm:w-auto">
        {loading ? "Redirecting to Stripe Checkout..." : label}
      </button>
      {err && <p className="text-xs text-red-600">{err}</p>}
    </div>
  );
}
