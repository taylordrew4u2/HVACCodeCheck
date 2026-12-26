"use client";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QuoteAuditForm, QuoteItems, emptyFlags } from "@/components/QuoteAuditForm";
import { askedItems, CHECKLIST_ITEMS as items } from "@/lib/checklist";
import { computeScopeScore } from "@/lib/scorer";
import type { ScopeFlags, TypedJob } from "@/lib/types";

const fields = Object.keys(items) as (keyof ScopeFlags)[];

function PrintGroup({ checked, entries }: { checked: boolean; entries: (keyof ScopeFlags)[] }) {
  return (
    <section>
      <h2>{checked ? "Checked" : "To confirm"} <span>({entries.length})</span></h2>
      {entries.length ? (
        <ul>
          {entries.map(field => (
            <li key={field}>
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor">
                <rect x="1" y="1" width="14" height="14" rx="2" />
                {checked && <path d="m4 8 3 3 5-6" strokeWidth="2" />}
              </svg>
              {items[field]}
            </li>
          ))}
        </ul>
      ) : <p>All items marked.</p>}
    </section>
  );
}

export function QuoteChecklist({ reports }: { reports?: { price: string | null } }) {
  const [flags, setFlags] = useState(emptyFlags);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<TypedJob | "">("");
  const panel = useRef<HTMLElement>(null);
  const printHint = useId();
  const asked = job ? askedItems(job) : fields;
  // The report scorer counts items outside the chosen job as covered.
  // Keep the original selections intact if the customer changes jobs.
  const scored = { ...flags };
  for (const field of fields) if (!asked.includes(field)) scored[field] = true;
  const { score } = computeScopeScore(scored);
  const checked = asked.filter(field => flags[field]);
  const canPrint = checked.length > 0;

  function changeReview(open: boolean) {
    setReviewing(open);
    if (!open) setJob("");
    requestAnimationFrame(() => {
      const node = panel.current;
      node?.querySelector<HTMLElement>(open ? "select" : "button")?.focus({ preventScroll: true });
      node?.scrollIntoView({ block: "nearest" });
    });
  }

  return (
    <section className="quote-checklist print:hidden" aria-label="Replacement quote checklist">
      <div className="site-card">
        <fieldset className="min-w-0" disabled={busy}>
          <legend>What’s included?</legend>
          <p className="mb-4 mt-2 text-sm text-[#506573]">
            Check only what you can find in writing. Your answers stay in this tab{reports ? " unless you submit a report" : ""}.
          </p>
          <QuoteItems asked={asked} flags={flags} onChange={setFlags} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <button type="button" className="site-link py-2" onClick={() => {
              setFlags(emptyFlags);
              setJob("");
              setReviewing(false);
            }}>Clear answers</button>
            <button type="button" className="site-link py-2 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={!canPrint} aria-describedby={printHint} onClick={() => window.print()}>
              Print checklist
            </button>
          </div>
          <p id={printHint} className="mt-1 text-sm text-[#506573]">
            {canPrint ? "Clearing answers won’t erase printed or saved copies." : "Check at least one item to print."}
          </p>
        </fieldset>
      </div>
      <aside className="site-card quote-panel" ref={panel}>
        <div className="quote-score" aria-live="polite" aria-atomic="true">
          <div className="flex items-center justify-between gap-2 font-bold">
            Scope score <span className="text-2xl tracking-tight">{score}/100</span>
          </div>
          <progress aria-label="Scope score" value={score} max={100} />
          <p>{checked.length} of {asked.length} items checked. The score measures written coverage only.</p>
        </div>
        {reports && reviewing ? (
          <QuoteAuditForm review={{ flags, job, setJob, setBusy, cancel: () => changeReview(false) }} />
        ) : (
          <>
            <h2>Know what to ask next</h2>
            {reports ? (
              <>
                <p className="mt-2 text-[#506573]">
                  Use your checklist to see which items need a closer look. You can review your answers before creating your summary.
                </p>
                <button type="button" className="site-button mt-5 w-full" onClick={() => changeReview(true)}>
                  Use my answers <span aria-hidden="true">→</span>
                </button>
                <p className="mt-3 text-sm text-[#506573]">
                  Free summary. No account or card required.
                  {reports.price && <> The optional full report costs {reports.price} once.</>}
                </p>
              </>
            ) : (
              <p className="mt-2 text-[#506573]">Print the checklist and ask your installer about any unchecked items before signing.</p>
            )}
          </>
        )}
      </aside>

      {/* Outside the page grid so print and keyboard shortcuts use the same full-width sheet. */}
      {canPrint && createPortal(
        <article className="quote-print-sheet hidden print:block">
          <header>
            <div>
              <p>HVACCodeCheck</p>
              <h1>Replacement quote checklist</h1>
            </div>
            <div>
              <p>Scope score</p>
              <strong>{score}<span>/100</span></strong>
            </div>
          </header>
          <p>Your score reflects the items you found in writing. Some items count more than others. An unchecked item may still be included in your quote.</p>
          <PrintGroup checked entries={checked} />
          <PrintGroup checked={false} entries={asked.filter(field => !flags[field])} />
        </article>,
        document.body
      )}
    </section>
  );
}
