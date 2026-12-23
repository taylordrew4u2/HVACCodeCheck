import type { Metadata } from "next";
import Link from "next/link";
import { QuoteChecklist } from "@/components/QuoteChecklist";

export const metadata: Metadata = {
  title: "HVAC Replacement Quote Checklist",
  description: "Check your HVAC replacement estimate for missing permits, warranties and scope details.",
  alternates: { canonical: "/quote-check" },
};

export default function QuoteCheckPage() {
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2 text-center">
        <h1 className="text-3xl font-extrabold text-slate-950">HVAC Replacement Quote Checklist</h1>
        <p className="text-sm text-slate-600">
          Compare estimates side by side by opening a separate tab for each one. No uploads or accounts required.
        </p>
      </div>
      <QuoteChecklist />
      {typedReportsEnabled && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-base font-bold text-slate-900">
            Want a private scope summary link with regional price context?
          </h2>
          <p className="mt-1 text-sm text-slate-700">
            Enter your quote&apos;s job type, optional total, ZIP code, and written items to generate a shareable scope report. No document file, name, or email required.
          </p>
          <Link
            href="/quote-check/audit"
            className="mt-3 inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            Build a private quote scope report &rarr;
          </Link>
        </section>
      )}
    </div>
  );
}
