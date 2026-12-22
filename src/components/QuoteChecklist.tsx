"use client";
import { useState } from "react";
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

export function QuoteChecklist() {
  const [flags, setFlags] = useState(empty);
  const { score, deductions } = computeScopeScore(flags);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <fieldset>
        <legend className="text-xl font-bold">What does your replacement quote include?</legend>
        <p className="my-3 text-sm text-slate-600">Check each item you can find in writing. Your answers stay in this tab.</p>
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
        <p className="mt-1 text-sm">{deductions.length ? 'Ask about the unchecked items before signing.' : 'All nine items are covered.'} This weighted score measures written coverage only.</p>
      </div>
      <button type="button" className="mt-3 text-sm font-semibold underline" onClick={() => setFlags(empty)}>Clear answers</button>
    </section>
  );
}
