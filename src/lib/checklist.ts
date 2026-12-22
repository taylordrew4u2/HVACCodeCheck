import type { ScopeFlags, TypedJob } from "./types";

// The nine checklist items in display order, shared by the checklist and by pages that preview it.
export const CHECKLIST_ITEMS = {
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

// Job types the typed report form offers. The first three are the city price table's service types.
export const JOB_TYPES = {
  "ac-replacement": "Central AC replacement",
  "furnace-replacement": "Furnace replacement",
  "heat-pump-install": "Heat pump install",
  "ac-and-furnace": "AC and furnace together",
} satisfies Record<TypedJob, string>;

// A furnace-only job does not open the refrigerant circuit, so its line plan is neither asked nor scored.
const NOT_ASKED: Partial<Record<TypedJob, (keyof ScopeFlags)[]>> = {
  "furnace-replacement": ["line_set_plan_specified"],
};

export function askedItems(job: TypedJob): (keyof ScopeFlags)[] {
  const skipped = NOT_ASKED[job] ?? [];
  return (Object.keys(CHECKLIST_ITEMS) as (keyof ScopeFlags)[]).filter(item => !skipped.includes(item));
}
