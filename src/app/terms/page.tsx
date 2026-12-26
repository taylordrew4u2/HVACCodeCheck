import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Use & HVAC Safety Disclaimer",
  description: "Terms of use, residential mechanical and electrical safety warnings, and non-affiliation notice for HVACCodeCheck.com.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-950">Terms of Use &amp; Mechanical Safety Disclaimer</h1>
        <p className="mt-1 text-sm text-slate-500">Effective Date: December 22, 2026</p>
      </div>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">1. Educational Reference</h2>
        <p>
          hvaccodecheck.com provides educational summaries of residential HVAC control board status codes, regional replacement cost ranges, and written-estimate scope checklists. Information on this site is not a substitute for an on-site diagnosis by a licensed HVAC/R technician, electrician, or mechanical engineer.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">2. Life-Safety, Gas, Electrical &amp; Refrigerant Warning</h2>
        <p>
          Electrical parts, fuel systems and pressurized refrigerants can cause serious injury. Leave panels closed and have a licensed technician assess faults. Never bypass a safety device. If you suspect a gas leak or carbon monoxide exposure, or a carbon monoxide alarm sounds, leave immediately. Avoid electrical switches, flames and phones near a possible gas leak. Call 911 from a safe distance outside and wait for emergency responders to clear the building before returning.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">3. Trademark Independence &amp; Cost Benchmarks</h2>
        <p>
          Carrier, Bryant, Trane, American Standard, Goodman, Amana, Lennox, Rheem, Ruud, York, Coleman, Mitsubishi Electric, Daikin, Fujitsu, Bosch, and other manufacturer names are trademarks of their respective owners. hvaccodecheck.com is an independent publisher and is not endorsed by or affiliated with any equipment manufacturer. Cost ranges are illustrative budgets. We have no record of actual bids or sales behind these examples. ZIP prefixes can span multiple communities. Obtain a written estimate and confirm local requirements, rebates and tax credits separately.
        </p>
      </section>
    </div>
  );
}
