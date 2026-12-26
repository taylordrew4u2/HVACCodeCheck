import { reportOptions } from "@/lib/report-options";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteAuditForm } from "@/components/QuoteAuditForm";

// Read the switch on every request. A prerendered copy would freeze it at build time and
// could show a form whose save route is closed.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (process.env.ENABLE_TYPED_REPORTS !== "true") return {};
  return {
    title: "HVAC Quote Scope Report",
    description: "Type what your HVAC replacement quote says and get a scope report on a private link.",
    alternates: { canonical: "/quote-check/audit" },
  };
}

export default function QuoteAuditPage() {
  const reports = reportOptions();
  if (!reports) notFound();
  return (
    <div className="site-page site-narrow">
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <span aria-hidden="true">/</span>
          <Link href="/quote-check">Quote checklist</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Private report</span>
        </nav>
        <h1>HVAC Quote Scope Report</h1>
        <p>
          Tell us what your quote includes. We’ll use your answers to create a free summary with a private link. No account or file needed.
          {reports.price && <> The full report is a paid option with a one-time price of {reports.price}.</>}
        </p>
      </section>
      <div className="site-content site-narrow">
        <QuoteAuditForm />
        <p className="text-center text-[#506573]">
          Prefer to keep your answers in this tab?{" "}
          <Link href="/quote-check" className="site-link">Use the printable quote checklist</Link>.
        </p>
      </div>
    </div>
  );
}
