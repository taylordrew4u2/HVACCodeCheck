"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Script from "next/script";
import { SeverityTier } from "@/lib/types";

export function PayPerCallBanner({ pageSubId, severity }: { pageSubId: string; severity: SeverityTier }) {
  const [inHours, setInHours] = useState<boolean | null>(null);
  const fallbackPhone = process.env.NEXT_PUBLIC_FALLBACK_PHONE;
  const fallbackDisplay = process.env.NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY || fallbackPhone;
  const mcSiteId = process.env.NEXT_PUBLIC_MC_SITE_ID;
  const mcCampaignId = process.env.NEXT_PUBLIC_MC_CAMPAIGN_ID;

  useEffect(() => {
    const now = new Date();
    const day = now.getDay();
    const hour = now.getHours();
    setInHours(day !== 0 && hour >= 7 && hour < 20);
  }, []);

  if (!fallbackPhone || fallbackPhone.replace(/\D/g, "").endsWith("8005550199")) return null;
  if (inHours === false) {
    return (
      <div className="rounded-xl border border-slate-700 bg-slate-900 p-6 text-white shadow-md">
        <span className="inline-block rounded bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
          After-Hours Diagnostic Tool
        </span>
        <h3 className="mt-2 text-lg font-bold">Already have a repair or replacement estimate?</h3>
        <p className="mt-1 text-sm text-slate-300">
          Upload a contractor PDF or photo to check missing warranty terms, permit exclusions, and regional price benchmarks in 60 seconds.
        </p>
        <Link href="/quote-check" className="mt-4 inline-flex items-center rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400">
          Check Your Quote &rarr;
        </Link>
      </div>
    );
  }

  const isCritical = severity === "critical_safety";
  return (
    <div className={`rounded-xl border p-6 shadow-md ${isCritical ? "border-red-300 bg-red-950 text-white" : "border-slate-700 bg-slate-900 text-white"}`}>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <span className={`inline-block rounded px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${isCritical ? "bg-red-500/30 text-red-200" : "bg-emerald-500/20 text-emerald-300"}`}>
            {isCritical ? "Safety Lockout Alert" : "Live Technician Dispatch"}
          </span>
          <h3 className="mt-2 text-lg font-bold">
            {isCritical ? "Safety circuit tripped — connect with a licensed HVAC technician" : "Need hands-on diagnosis? Speak with an available local HVAC tech"}
          </h3>
          <p className="mt-1 text-xs text-slate-300">
            Independent diagnostic reference. Calls connect to a third-party residential HVAC service partner; compensation may be received for qualified calls.
          </p>
        </div>
        <a href={`tel:${fallbackPhone}`} className="hvac-dni-phone inline-flex shrink-0 items-center justify-center rounded-lg bg-emerald-500 px-5 py-3 text-base font-bold text-slate-950 shadow hover:bg-emerald-400">
          Call {fallbackDisplay}
        </a>
      </div>
      {mcSiteId && mcCampaignId && (
        <Script
          src="https://marketcall.com/js/mc-calltracking.js"
          strategy="afterInteractive"
          onLoad={() => {
            const w = window as unknown as { mcc?: (cmd: string, opts: Record<string, unknown>) => void };
            if (!w.mcc) return;
            w.mcc("init", { site: Number(mcSiteId), serviceBaseUrl: "https://www.marketcall.com" });
            w.mcc("requestTrackingNumber", {
              campaign: Number(mcCampaignId),
              subid: pageSubId,
              selector: [{ type: "dom", value: "a.hvac-dni-phone" }],
            });
          }}
        />
      )}
    </div>
  );
}
