import { ReportActions } from "@/components/ReportActions";
import { canPurchase, newCheckoutsEnabled, priceCents, withinRetryWindow } from "@/lib/checkout";
import type { QuoteAuditRow } from "@/lib/types";
import { PaymentStatus } from "./PaymentStatus";
import { UnlockButton } from "./UnlockButton";

export function Report({ audit, readOnly = false }: { audit: QuoteAuditRow; readOnly?: boolean }) {
  const { extracted_quote, audit_result, scope_score, is_paid } = audit;
  const hasStatus = Boolean(readOnly || audit.checkout_attempt || audit.stripe_session_id || audit.checkout_failed_intent);
  const stalled = audit.checkout_attempt && !audit.stripe_session_id && !withinRetryWindow(audit.checkout_reserved_at ?? null);
  const offer = !is_paid && !stalled && !audit.checkout_failed_intent && !readOnly && canPurchase(audit.expires_at) && newCheckoutsEnabled()
    ? priceCents(audit.checkout_amount) : null;
  // A typed report is built from the homeowner's answers. The site never saw the quote, so it
  // must not present itself as an audit of the document.
  const typed = extracted_quote.typed;
  // Only a typed report's paid section is read before payment, and only to count what it holds.
  let typedOffer = "";
  if (typed) {
    const missing = audit_result.paid_report.full_scope_gaps.length;
    const questions = audit_result.paid_report.contractor_questions.length;
    typedOffer = (missing
      ? `Includes why ${missing === 1 ? "the 1 item" : `each of the ${missing} items`} not found matters, ${questions} questions to ask before signing, and a checklist for comparing bids.`
      : `Nothing was missing from your answers, so this adds only ${questions} standard questions to ask and a checklist for comparing bids.`)
      + " It is built from the answers you typed. We have not seen your quote.";
  }
  const scoreColor = scope_score >= 75 ? "text-emerald-700 bg-emerald-50 border-emerald-200" : scope_score >= 50 ? "text-amber-800 bg-amber-50 border-amber-200" : "text-red-800 bg-red-50 border-red-200";

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <nav className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500 print:hidden">
        <a href="/quote-check" className="hover:text-slate-900">&larr; Quote checklist</a>
        <div className="flex items-center gap-4">
          <a href="/costs" className="hover:text-slate-900">Regional benchmarks</a>
          <a href="/codes" className="hover:text-slate-900">Error code lookup &rarr;</a>
        </div>
      </nav>
      <ReportActions allowBookmark={!readOnly} />

      <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">{typed ? "Quote scope report from your answers" : "Forensic Scope & Warranty Report"}</span>
            <h1 className="mt-1 text-2xl font-extrabold text-slate-950">{audit_result.free_preview.headline_verdict}</h1>
          </div>
          <div className={`rounded-xl border px-4 py-3 text-center ${scoreColor}`}>
            <p className="text-xs font-bold uppercase">Scope Completeness</p>
            <p className="text-3xl font-extrabold">{scope_score}/100</p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 text-sm sm:grid-cols-3">
          <div>
            <span className="text-xs text-slate-500">Quoted Total</span>
            <p className="font-bold text-slate-900">{extracted_quote.total_quoted_usd ? `$${extracted_quote.total_quoted_usd.toLocaleString()}` : typed ? "Not entered" : "Not clearly stated"}</p>
          </div>
          <div>
            <span className="text-xs text-slate-500">Job Classification</span>
            <p className="font-bold capitalize text-slate-900">{typed ? typed.job_label : extracted_quote.job_type}</p>
          </div>
          <div>
            <span className="text-xs text-slate-500">ZIP / Sq. Ft. Context</span>
            <p className="font-bold text-slate-900">{audit.zip_code || "No ZIP"} {audit.home_sqft ? `• ${audit.home_sqft} sq ft` : ""}</p>
          </div>
        </div>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-slate-900">Free Summary: Top Scope Omissions &amp; Regional Context</h2>
        <p className="mt-2 text-sm text-slate-700">{audit_result.free_preview.benchmark_context}</p>
        {audit_result.free_preview.top_2_gaps.length > 0 ? (
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm font-medium text-slate-800">
            {audit_result.free_preview.top_2_gaps.map((g, idx) => <li key={idx}>{g}</li>)}
          </ul>
        ) : (
          <p className="mt-4 text-sm font-medium text-emerald-800">
            Every checked item was marked as present in writing on your quote.
          </p>
        )}
      </section>

      {!is_paid && hasStatus && (
        <PaymentStatus authorization={readOnly ? { ref: audit.id } : { token: audit.access_token }} />
      )}
      {is_paid ? (
        <div className="space-y-6">
          <section className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm">
            <span className="rounded bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">{typed ? "Unlocked full report" : "Unlocked Full Audit"}</span>
            <h2 className="mt-3 text-xl font-bold text-slate-900">All Flagged Scope &amp; Change-Order Risks</h2>
            {audit_result.paid_report.full_scope_gaps.length > 0 ? (
            <div className="mt-4 space-y-3">
              {audit_result.paid_report.full_scope_gaps.map((gap, idx) => (
                <div key={idx} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-slate-900">{gap.item}</p>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold uppercase text-slate-700">{gap.risk_level} risk</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{gap.why_it_matters}</p>
                </div>
              ))}
            </div>
            ) : (
              <p className="mt-3 text-sm text-slate-700">
                No missing checklist items were flagged from your answers. Use the verification questions and bid-comparison points below before signing.
              </p>
            )}
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-bold text-slate-900">Contractor Verification Script (Ask Before Signing)</h2>
            <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm text-slate-800">
              {audit_result.paid_report.contractor_questions.map((q, idx) => <li key={idx}>{q}</li>)}
            </ol>
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-bold text-slate-900">Warranty &amp; Apples-to-Apples Bid Checklist</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
              {audit_result.paid_report.warranty_and_fine_print_notes.map((n, idx) => <li key={idx}>{n}</li>)}
              {audit_result.paid_report.apples_to_apples_checklist.map((c, idx) => <li key={`chk-${idx}`}>{c}</li>)}
            </ul>
          </section>
        </div>
      ) : audit.checkout_failed_intent ? (
        <p>This payment needs review. Please do not pay again.</p>
      ) : !canPurchase(audit.expires_at) ? (
        <p>Checkout is closed for this report. Your summary remains available.</p>
      ) : stalled ? (
        <p>We couldn’t confirm the earlier checkout. Use “Check payment status” above. If you paid, please don’t pay again.</p>
      ) : offer !== null ? (
        <section className="print:hidden rounded-2xl border-2 border-amber-300 bg-white p-6 shadow-md">
          <h2 className="text-xl font-extrabold text-slate-950">{typed ? "Unlock the full report and contractor questions" : "Unlock Full Line-by-Line Scope Audit & Contractor Interrogation Script"}</h2>
          <p className="mt-2 text-sm text-slate-600">
            One-time ${(offer / 100).toFixed(2)} unlock via Stripe. Keep your original private report link. {typed ? typedOffer : `Includes all ${audit.score_deductions.length} flagged scope deductions, 6–8 pointed contractor verification questions, warranty registration traps, and an apples-to-apples second-bid checklist.`}
          </p>
          {!typed && <div className="my-5 select-none space-y-2 rounded-xl bg-slate-100 p-4 blur-sm">
            <p className="font-bold">1. Will your company pull the municipal mechanical permit and schedule city inspection?</p>
            <p className="font-bold">2. Are you replacing the copper refrigerant line-set or flushing with Rx11?</p>
            <p className="font-bold">3. Please list exact AHRI matched indoor evaporator coil SKU and labor warranty years.</p>
          </div>}
          <UnlockButton token={audit.access_token} expectedCents={offer} hasStatus={hasStatus} label={typed ? "Unlock the full report" : undefined} />
        </section>
      ) : null}
    </div>
  );
}
