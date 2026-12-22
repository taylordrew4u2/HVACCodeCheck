import type { Metadata } from "next";
export const metadata: Metadata = { title: "Terms of Use & HVAC Safety Disclaimer" };
export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-extrabold text-slate-950">Terms of Use &amp; Mechanical Safety Disclaimer</h1>
      <p className="text-sm text-slate-700">
        hvaccodecheck.com provides educational summaries of residential HVAC status codes and automated written-estimate completeness checks, not licensed engineering or mechanical contractor advice. Always disconnect power and shut off gas before opening HVAC cabinets and hire licensed technicians for gas, high-voltage, combustion, or EPA-regulated refrigerant work.
      </p>
    </div>
  );
}
