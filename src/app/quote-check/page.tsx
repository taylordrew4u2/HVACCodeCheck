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
    <div className="site-page site-narrow">
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Quote checklist</span>
        </nav>
        <h1>Check a replacement quote</h1>
        <p>
          Review one estimate with the free checklist below. To compare two quotes side by side, print the blank one-page worksheet.
        </p>
        <div className="site-actions">
          <a href="#checklist" className="site-button">Check one quote</a>
          <a href="/hvac-quote-comparison.pdf" download className="site-button-secondary">
            Download two-quote worksheet (PDF)
          </a>
        </div>
      </section>
      <div className="site-content site-narrow">
        <div id="checklist" className="scroll-mt-5">
          <QuoteChecklist />
        </div>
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
        {typedReportsEnabled && (
          <section className="site-card space-y-3">
            <h2 className="text-xl font-bold tracking-tight">Want a private quote report?</h2>
            <p>
              On the next page, enter your job type and select the items in your quote. You can add a total and ZIP code for regional context.
              The site receives those answers when you submit the form. Your checklist here stays in this tab.
            </p>
            <Link href="/quote-check/audit" className="site-button">Build a private quote report</Link>
          </section>
        )}
      </div>
    </div>
  );
}
