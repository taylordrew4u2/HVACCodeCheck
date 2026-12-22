import type { Metadata } from "next";
export const metadata: Metadata = { title: "Affiliate & Pay-Per-Call Disclosure" };
export default function DisclosurePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-extrabold text-slate-950">FTC Affiliate &amp; Dispatch Compensation Disclosure</h1>
      <p className="text-sm text-slate-700">
        hvaccodecheck.com is an independent diagnostic and quote-comparison resource. When you call a dispatch phone number displayed on a diagnostic or regional cost page, your call connects to a third-party residential HVAC service network, and we may receive a referral fee for qualified calls at no added cost to you.
      </p>
    </div>
  );
}
