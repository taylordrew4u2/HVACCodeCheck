import type { Metadata } from "next";
import Link from "next/link";
import { QuoteChecklist } from "@/components/QuoteChecklist";

export const metadata: Metadata = {
  title: "Printable HVAC Quote Comparison Checklist",
  description: "Compare two written HVAC replacement quotes across nine items. Print a blank worksheet or check one estimate at a time in your browser.",
  alternates: { canonical: "/quote-check" },
};

export default function QuoteCheckPage() {
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2 text-center">
        <h1 className="text-3xl font-extrabold text-slate-950">Printable HVAC Quote Comparison Checklist</h1>
        <p className="text-sm text-slate-600">
          Compare two HVAC replacement quotes side by side on paper, or use the nine-item checklist below for one estimate at a time. No account or file needed.
        </p>
        <div className="pt-2">
          <a
            href="/hvac-quote-comparison.pdf"
            download
            className="inline-block rounded-lg bg-emerald-800 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-900 focus-visible:outline-offset-2"
          >
            Download blank two-quote worksheet (PDF)
          </a>
          <p className="mt-2 text-sm text-slate-600">
            Print the one-page PDF before you start. It stays blank even if you check items below.
          </p>
        </div>
      </div>
      <QuoteChecklist />
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
        <h2 className="text-lg font-bold text-slate-900">How do I compare warranty coverage?</h2>
        <p>
          For example, Quote A mentions a parts warranty but says nothing about labor. Quote B lists both.
          Leave labor coverage blank for A until the installer confirms it in writing.
        </p>
        <blockquote className="border-l-4 border-emerald-700 pl-3 font-medium text-slate-900">
          “How long is labor covered, and where is that written in the quote?”
        </blockquote>
        <p>
          A blank means you still have a question. When you compare totals, check which items each price includes.
          You can also review our{" "}
          <Link href="/costs" className="font-semibold underline underline-offset-2">regional HVAC cost examples</Link>.
        </p>
      </section>
      {typedReportsEnabled && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-base font-bold text-slate-900">
            Want a private scope summary link with regional price context?
          </h2>
          <p className="mt-1 text-sm text-slate-700">
            The report sends your selected items, job type and any optional total or ZIP code you enter to this site. For a check that stays in this tab, use the checklist above.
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
