import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Affiliate & Pay-Per-Call Disclosure",
  description: "FTC compensation, referral, and editorial independence disclosure for HVACCodeCheck.com.",
  alternates: { canonical: "/disclosure" },
};

export default function DisclosurePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-950">FTC Affiliate &amp; Dispatch Compensation Disclosure</h1>
        <p className="mt-1 text-sm text-slate-500">Effective Date: December 22, 2026</p>
      </div>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">1. Dispatch Phone Numbers &amp; Referral Compensation</h2>
        <p>
          hvaccodecheck.com is an independent residential HVAC diagnostic and quote-comparison resource. When a live technician dispatch banner is active on a diagnostic or regional cost page and you call the displayed telephone number, your call connects to a third-party residential HVAC service network. We may receive a pay-per-call referral fee for qualified service calls at no added cost to you.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">2. Editorial &amp; Scoring Independence</h2>
        <p>
          Our fault-code severity classifications, safe first checks, regional price ranges, and weighted nine-item quote scope scores follow fixed deterministic rules. Contractors and dispatch networks cannot pay to alter error-code meanings, suppress safety warnings, or change a quote&apos;s scope completeness score.
        </p>
      </section>
    </div>
  );
}
