"use client";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { computeScopeScore } from "@/lib/scorer";
import type { ScopeFlags } from "@/lib/types";

const items = {
  permit_and_inspection_included: "Permit and final inspection",
  manual_j_load_calc_mentioned: "Manual J sizing calculation",
  labor_warranty_stated: "Length of labor warranty",
  parts_warranty_stated: "Parts and compressor warranty terms",
  warranty_registrar_stated: "Who registers the warranty and when",
  line_set_plan_specified: "Plan for replacing or reusing refrigerant lines",
  electrical_work_specified: "Electrical work included in the price",
  itemized_labor_vs_materials: "Separate equipment and labor costs",
  old_unit_disposal_included: "Refrigerant recovery and old unit removal",
} satisfies Record<keyof ScopeFlags, string>;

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
    <section className="quote-checklist rounded-2xl border border-slate-200 bg-white p-6 shadow-sm print:hidden">
      <fieldset>
        <legend className="text-xl font-bold">What does your replacement quote include?</legend>
        <p className="my-3 text-sm text-slate-600">Check each item you can find in writing. Your answers stay in this tab unless you print or save a copy.</p>
        {fields.map(field => (
          <label key={field} className="flex cursor-pointer items-center gap-3 border-t py-2 text-sm">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-700" checked={flags[field]}
              onChange={e => setFlags({...flags, [field]: e.target.checked})} />
            {items[field]}
          </label>
        ))}
      </fieldset>
      <div className="mt-3 rounded-xl bg-slate-900 p-4 text-white" aria-live="polite">
        <p className="font-bold">Scope score {score}/100</p>
        <progress aria-label="Scope score" className="w-full accent-emerald-400" value={score} max={100} />
        <p className="mt-1 text-sm">{deductions.length ? 'Ask about the unchecked items before signing.' : 'All nine items marked.'} This weighted score measures written coverage only.</p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm font-semibold">
        <button
          type="button"
          className="rounded-lg bg-emerald-800 px-4 py-3 text-white hover:bg-emerald-900 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          disabled={!canPrint}
          aria-describedby={printHint}
          onClick={() => window.print()}
        >
          Print checklist
        </button>
        <button type="button" className="py-3 underline underline-offset-4" onClick={() => setFlags(empty)}>Clear answers</button>
      </div>
      <p id={printHint} className="mt-2 text-sm text-slate-600">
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
