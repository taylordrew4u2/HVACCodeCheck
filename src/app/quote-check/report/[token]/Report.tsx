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
    <div className="site-content site-narrow break-words">
      <nav className="site-actions text-sm font-semibold text-[#506573] print:hidden" aria-label="Related tools">
        <a href="/quote-check" className="hover:underline">&larr; Quote checklist</a>
        <a href="/costs" className="hover:underline">Cost examples</a>
        <a href="/codes" className="hover:underline">Error code lookup</a>
      </nav>
      <header className="rounded-2xl bg-[#102c3d] p-5 text-white sm:p-7 print:border print:bg-white print:text-black">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div>
            <span className="text-sm font-semibold text-[#ffca6c] print:text-black">{typed ? "Quote scope report from your answers" : "Forensic Scope & Warranty Report"}</span>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">{audit_result.free_preview.headline_verdict}</h1>
          </div>
          <div className={`flex shrink-0 items-center justify-between gap-2 rounded-xl border px-4 py-3 text-center sm:block ${scoreColor}`}>
            <p className="text-sm font-bold">Scope score</p>
            <p className="text-2xl font-extrabold tabular-nums">{scope_score}/100</p>
          </div>
        </div>
        <dl className="mt-5 grid gap-3 border-t border-white/20 pt-5 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-[#d1e0e9] print:text-black">Quoted total</dt>
            <dd className="font-bold">{extracted_quote.total_quoted_usd ? `$${extracted_quote.total_quoted_usd.toLocaleString()}` : typed ? "Not entered" : "Not clearly stated"}</dd>
          </div>
          <div>
            <dt className="text-[#d1e0e9] print:text-black">Job type</dt>
            <dd className="font-bold">{typed ? typed.job_label : extracted_quote.job_type}</dd>
          </div>
          <div>
            <dt className="text-[#d1e0e9] print:text-black">ZIP code {audit.home_sqft ? "and home size" : ""}</dt>
            <dd className="font-bold">{audit.zip_code || "No ZIP"} {audit.home_sqft ? `• ${audit.home_sqft} sq ft` : ""}</dd>
          </div>
        </dl>
      </header>
      <ReportActions allowBookmark={!readOnly} />

      <section className="site-card">
        <h2 className="text-xl font-bold tracking-tight">Your free summary</h2>
        <p className="mt-2 leading-relaxed text-[#506573]">{audit_result.free_preview.benchmark_context}</p>
        {audit_result.free_preview.top_2_gaps.length > 0 ? (
          <ul className="mt-4 list-disc space-y-2 pl-5 font-medium">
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
          <section className="site-card">
            <span className="rounded bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">{typed ? "Unlocked full report" : "Unlocked Full Audit"}</span>
            <h2 className="mt-3 text-xl font-bold tracking-tight">Items to confirm before signing</h2>
            {audit_result.paid_report.full_scope_gaps.length > 0 ? (
            <div className="mt-4 space-y-3">
              {audit_result.paid_report.full_scope_gaps.map((gap, idx) => (
                <div key={idx} className="break-inside-avoid rounded-xl border border-[#dce5e9] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
          <section className="site-card">
            <h2 className="text-xl font-bold tracking-tight">Questions to ask your contractor</h2>
            <ol className="mt-4 list-decimal space-y-3 pl-5 marker:font-bold marker:text-[#17546b]">
              {audit_result.paid_report.contractor_questions.map((q, idx) => <li key={idx}>{q}</li>)}
            </ol>
          </section>
          <section className="site-card">
            <h2 className="text-xl font-bold tracking-tight">Compare warranties and bids</h2>
            <ul className="mt-4 list-disc space-y-3 pl-5">
              {audit_result.paid_report.warranty_and_fine_print_notes.map((n, idx) => <li key={idx}>{n}</li>)}
              {audit_result.paid_report.apples_to_apples_checklist.map((c, idx) => <li key={`chk-${idx}`}>{c}</li>)}
            </ul>
          </section>
        </div>
      ) : audit.checkout_failed_intent ? (
        <p className="site-card font-semibold" role="alert">This payment needs review. Please do not pay again.</p>
      ) : !canPurchase(audit.expires_at) ? (
        <p className="site-card">Checkout is closed for this report. Your summary remains available.</p>
      ) : stalled ? (
        <p className="site-card" role="alert">We couldn’t confirm the earlier checkout. Use “Check payment status” above. If you paid, please don’t pay again.</p>
      ) : offer !== null ? (
        <section className="site-card space-y-4 ring-2 ring-[#ffb331] print:hidden">
          <h2 className="text-xl font-extrabold text-slate-950">{typed ? "Unlock the full report and contractor questions" : "Unlock Full Line-by-Line Scope Audit & Contractor Interrogation Script"}</h2>
          <p className="leading-relaxed text-[#506573]">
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
