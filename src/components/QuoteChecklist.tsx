"use client";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { CHECKLIST_ITEMS as items } from "@/lib/checklist";
import { computeScopeScore } from "@/lib/scorer";
import type { ScopeFlags } from "@/lib/types";

const fields = Object.keys(items) as (keyof ScopeFlags)[];
const empty = Object.fromEntries(fields.map(field => [field, false])) as Record<keyof ScopeFlags, boolean>;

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
      ) : <p>All nine items marked.</p>}
    </section>
  );
}

export function QuoteChecklist() {
  const [flags, setFlags] = useState(empty);
  const printHint = useId();
  const { score, deductions } = computeScopeScore(flags);
  const checked = fields.filter(field => flags[field]);
  const canPrint = checked.length > 0;

  return (
    <section className="quote-checklist site-card print:hidden">
      <fieldset className="min-w-0">
        <legend className="text-xl font-bold leading-tight tracking-tight sm:text-2xl">What does your replacement quote include?</legend>
        <p className="mb-5 mt-2 text-[#506573]">Check each item you can find in writing. Your answers stay in this tab unless you print or save a copy.</p>
        {fields.map(field => (
          <label key={field} className="flex min-h-12 cursor-pointer items-center gap-3 border-t border-[#dce5e9] py-3 text-[15px] hover:bg-[#f4f8f9] focus-within:bg-[#f4f8f9]">
            <input type="checkbox" className="h-5 w-5 shrink-0 cursor-pointer accent-[#17546b]" checked={flags[field]}
              onChange={e => setFlags({...flags, [field]: e.target.checked})} />
            {items[field]}
          </label>
        ))}
      </fieldset>
      <div className="mt-4 rounded-xl bg-[#102c3d] p-5 text-white" aria-live="polite">
        <p className="flex items-baseline justify-between gap-3 font-semibold">
          Scope score <span className="text-xl font-bold tabular-nums">{score}/100</span>
        </p>
        <progress aria-label="Scope score" className="my-3 block h-2 w-full overflow-hidden rounded-full accent-[#ffb331]" value={score} max={100} />
        <p className="text-sm leading-relaxed text-[#d1e0e9]">
          {deductions.length ? 'Ask about the unchecked items before signing.' : 'All nine items marked.'} This weighted score measures written coverage only.
        </p>
      </div>
      <div className="site-actions mt-5">
        <button
          type="button"
          className="site-button disabled:cursor-not-allowed disabled:opacity-60"
          disabled={!canPrint}
          aria-describedby={printHint}
          onClick={() => window.print()}
        >
          Print checklist
        </button>
        <button type="button" className="site-link px-2 py-3 text-sm" onClick={() => setFlags(empty)}>Clear answers</button>
      </div>
      <p id={printHint} className="mt-2 text-sm text-[#506573]">
        {canPrint ? "Clearing answers won’t erase printed or saved copies." : "Check at least one item to print."}
      </p>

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
          <PrintGroup checked={false} entries={fields.filter(field => !flags[field])} />
        </article>,
        document.body
      )}
    </section>
  );
}
