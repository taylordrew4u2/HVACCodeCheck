import { reportOptions } from "@/lib/report-options";
import type { Metadata } from "next";
import Link from "next/link";
import { QuoteChecklist } from "@/components/QuoteChecklist";

export const metadata: Metadata = {
  title: "Printable HVAC Quote Comparison Checklist",
  description: "Compare two written HVAC replacement quotes across nine items. Print a blank worksheet or check one estimate at a time in your browser.",
  alternates: { canonical: "/quote-check" },
};

export default function QuoteCheckPage() {
  const reports = reportOptions();

  return (
    <div className="site-page">
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Quote checklist</span>
        </nav>
        <span className="quote-eyebrow">Free quote checklist</span>
        <h1>What’s missing from your quote?</h1>
        <p>Check what your installer put in writing. {reports ? "Get a free summary of what to ask before signing." : "Print a list of what to ask about before you sign."}</p>
      </section>
      <div className="site-content">
        <div id="checklist" className="scroll-mt-5">
          <QuoteChecklist reports={reports} />
        </div>
        <section className="site-card space-y-3">
          <h2>Comparing two estimates?</h2>
          <p>Print a blank, one-page worksheet to compare costs and coverage side by side.</p>
          <div className="site-actions">
            <a href="/hvac-quote-comparison.pdf" download className="site-button-secondary">
              Download two-quote worksheet (PDF)
            </a>
            {reports && <Link href="/quote-check/audit" prefetch={false} className="site-link">Start a separate private report</Link>}
          </div>
        </section>
        <section className="site-card space-y-3">
          <h2 className="text-xl font-bold tracking-tight">How do I compare warranty coverage?</h2>
          <p>
            Suppose Quote A lists a parts warranty and Quote B covers both parts and labor.
            Leave labor coverage blank for A until the installer confirms it in writing. Here’s one question to ask.
          </p>
          <blockquote className="border-l-4 border-[#ffb331] pl-4 font-semibold">
            “How long is labor covered, and where is that written in the quote?”
          </blockquote>
          <p>
            Compare what each price includes, then look at{" "}
            <Link href="/costs" className="site-link">regional HVAC cost examples</Link>.
          </p>
        </section>
      </div>
    </div>
  );
}
