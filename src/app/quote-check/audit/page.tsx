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
  if (process.env.ENABLE_TYPED_REPORTS !== "true") notFound();
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2 text-center">
        <h1 className="text-3xl font-extrabold text-slate-950">HVAC Quote Scope Report</h1>
        <p className="text-sm text-slate-600">
          When you submit, this site receives your answers and creates a private report link. No file or account needed.
        </p>
        <p className="text-sm text-slate-600">
          Prefer to keep your answers in this tab?{" "}
          <Link href="/quote-check" className="font-semibold underline underline-offset-2">Use the printable quote checklist</Link>.
        </p>
      </div>
      <QuoteAuditForm />
    </div>
  );
}
