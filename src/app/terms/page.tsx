import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Use & HVAC Safety Disclaimer",
  description: "Terms of use, residential mechanical and electrical safety warnings, and non-affiliation notice for HVACCodeCheck.com.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <div className="site-page site-narrow">
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link> / <span aria-current="page">Terms and safety</span>
        </nav>
        <h1>Terms of Use &amp; Mechanical Safety Disclaimer</h1>
        <p>Effective December 22, 2026</p>
      </section>
      <div className="site-content site-narrow">
        <section className="site-card space-y-3 leading-relaxed">
          <h2>1. Educational Reference</h2>
          <p>
            hvaccodecheck.com provides educational summaries of residential HVAC control board status codes, regional replacement cost ranges, and written-estimate scope checklists. Information on this site is not a substitute for an on-site diagnosis by a licensed HVAC/R technician, electrician, or mechanical engineer.
          </p>
        </section>

        <section className="site-card space-y-3 leading-relaxed">
          <h2>2. Life-Safety, Gas, Electrical &amp; Refrigerant Warning</h2>
          <p>
            Electrical parts, fuel systems and pressurized refrigerants can cause serious injury. Leave panels closed and have a licensed technician assess faults. Never bypass a safety device. If you suspect a gas leak or carbon monoxide exposure, or a carbon monoxide alarm sounds, leave immediately. Avoid electrical switches, flames and phones near a possible gas leak. Call 911 from a safe distance outside and wait for emergency responders to clear the building before returning.
          </p>
        </section>

        <section className="site-card space-y-3 leading-relaxed">
          <h2>3. Trademark Independence &amp; Cost Benchmarks</h2>
          <p>
            Carrier, Bryant, Trane, American Standard, Goodman, Amana, Lennox, Rheem, Ruud, York, Coleman, Mitsubishi Electric, Daikin, Fujitsu, Bosch, and other manufacturer names are trademarks of their respective owners. hvaccodecheck.com is an independent publisher and is not endorsed by or affiliated with any equipment manufacturer. Cost ranges are illustrative budgets. We have no record of actual bids or sales behind these examples. ZIP prefixes can span multiple communities. Obtain a written estimate and confirm local requirements, rebates and tax credits separately.
          </p>
        </section>
      </div>
    </div>
  );
}
