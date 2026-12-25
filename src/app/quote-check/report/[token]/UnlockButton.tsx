"use client";

import { useRef, useState } from "react";
import { PaymentStatus } from "./PaymentStatus";

type CheckoutResult = { paid: true } | { url: string } | { error: string };

const unavailable = "We couldn’t open Stripe. Refresh this report and try again if you haven’t paid. If you paid, check payment status instead.";

// A gateway can replace the response with an HTML error page, even after
// Stripe opens a session. Never display that body or a parser exception.
async function requestCheckout(token: string, expectedCents: number, resume: boolean): Promise<CheckoutResult | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), resume ? 15000 : 30000);
  try {
    const res = await fetch("/api/checkout", {
      method: "POST", credentials: "same-origin", mode: "same-origin", cache: "no-store",
      redirect: "error", referrerPolicy: "no-referrer", signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(resume ? { resumeToken: token, expectedCents } : { token, expectedCents }),
    });
    if (res.status === 403 || res.status === 429) return { error: unavailable };
    if (!/^application\/json(?:;|$)/i.test(res.headers.get("content-type") ?? "")) return null;
    const data = await res.json();
    if (!res.ok) {
      // Only surface deliberate messages from the checkout route.
      if (res.status === 409 && typeof data?.error === "string") return { error: data.error };
      if (res.status === 410) return { error: "Checkout is closed for this report." };
      if (res.status === 400 || res.status === 404) return { error: "Reopen your original private report link." };
      return res.status >= 500 ? null : { error: unavailable };
    }
    if (data?.paid === true) return { paid: true };
    if (typeof data?.url !== "string") return null;
    const url = new URL(data.url);
    if (url.origin !== "https://checkout.stripe.com" || url.username || url.password) return { error: unavailable };
    return { url: url.href };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

type Props = { token: string; expectedCents: number; label?: string; hasStatus?: boolean };

export function UnlockButton({ token, expectedCents, label = "Unlock Full Audit & Contractor Script", hasStatus }: Props) {
  const busy = useRef(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");

  async function startCheckout() {
    if (busy.current) return;
    busy.current = true;
    setProgress("Opening Stripe Checkout…");
    setErr("");
    try {
      let result = await requestCheckout(token, expectedCents, false);
      if (!result) {
        setProgress("Checking for an existing checkout…");
        // Never repeat a create request after an ambiguous response.
        result = await requestCheckout(token, expectedCents, true);
      }
      if (result && "paid" in result) return window.location.reload();
      if (result && "url" in result) {
        window.location.assign(result.url);
        return;
      }
      setErr(result?.error || unavailable);
    } catch {
      setErr(unavailable);
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={startCheckout} disabled={!!progress} className="w-full rounded-xl bg-amber-500 px-6 py-3.5 text-base font-extrabold text-slate-950 shadow hover:bg-amber-400 disabled:opacity-60 sm:w-auto">
        {progress || label}
      </button>
      {err && <p role="alert" className="text-sm text-red-800">{err}</p>}
      {err && !hasStatus && <PaymentStatus authorization={{ token }} />}
    </div>
  );
}
