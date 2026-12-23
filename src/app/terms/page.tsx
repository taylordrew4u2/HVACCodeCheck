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
        <h2 className="text-base font-bold text-slate-900">1. Educational Reference Only — Not Licensed Contracting Advice</h2>
        <p>
          hvaccodecheck.com provides educational summaries of residential HVAC control board status codes, regional replacement cost ranges, and written-estimate scope checklists. Information on this site is not a substitute for an on-site diagnosis by a licensed HVAC/R technician, electrician, or mechanical engineer.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">2. Life-Safety, Gas, Electrical &amp; Refrigerant Warning</h2>
        <p>
          Residential furnaces, heat pumps, and air conditioners contain lethal line-voltage electricity (120V/240V), high-voltage DC inverter capacitors, pressurized refrigerants regulated under EPA Section 608, and natural gas or propane combustion components that can cause fire, explosion, or carbon monoxide poisoning. Never jumper or bypass limit switches, flame rollout switches, pressure switches, or gas valve interlocks. Always shut off electrical power and close manual gas valves before opening equipment access panels, and contact emergency services or your gas utility immediately if you smell gas or a carbon monoxide alarm sounds.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">3. Trademark Independence &amp; Cost Benchmarks</h2>
        <p>
          Carrier, Trane, Goodman, Amana, Lennox, Rheem, Ruud, York, Coleman, and other manufacturer names are trademarks of their respective owners. hvaccodecheck.com is an independent publisher and is not endorsed by or affiliated with any equipment manufacturer. Regional price ranges and OEM part figures reflect typical residential benchmarks and do not constitute a binding quote or guarantee of local contractor pricing, tax credits, or utility rebates.
        </p>
      </section>
    </div>
  );
}
