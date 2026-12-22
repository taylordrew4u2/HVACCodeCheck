import { ScopeFlags, ScoreDeduction } from "./types";

const DEDUCTION_RULES: { flag: keyof ScopeFlags; points: number; label: string }[] = [
  { flag: "permit_and_inspection_included", points: 18, label: "Municipal mechanical permit and final inspection not explicitly included" },
  { flag: "manual_j_load_calc_mentioned", points: 14, label: "No ACCA Manual J heat-load sizing calculation referenced" },
  { flag: "labor_warranty_stated", points: 14, label: "Contractor labor warranty duration not stated in writing" },
  { flag: "parts_warranty_stated", points: 12, label: "Manufacturer parts/compressor warranty terms omitted" },
  { flag: "warranty_registrar_stated", points: 10, label: "Unclear whether contractor registers OEM 10-year parts warranty within 60 days" },
  { flag: "line_set_plan_specified", points: 10, label: "Refrigerant copper line-set plan (replace vs. pressure-flush) unspecified" },
  { flag: "electrical_work_specified", points: 9, label: "Disconnect box, whip, breaker sizing, and surge protection not specified" },
  { flag: "itemized_labor_vs_materials", points: 7, label: "Lump-sum bundle with no breakdown of equipment vs. installation scope" },
  { flag: "old_unit_disposal_included", points: 6, label: "EPA refrigerant recovery and old equipment haul-away not confirmed" },
];

export function computeScopeScore(flags: ScopeFlags): { score: number; deductions: ScoreDeduction[] } {
  let score = 100;
  const deductions: ScoreDeduction[] = [];
  for (const rule of DEDUCTION_RULES) {
    if (!flags[rule.flag]) {
      score -= rule.points;
      deductions.push(rule);
    }
  }
  return { score: Math.max(0, score), deductions };
}
