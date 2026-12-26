import { askedItems, CHECKLIST_ITEMS, JOB_TYPES } from "./checklist";
import { computeScopeScore } from "./scorer";
import type { AuditSynthesis, CityCostBenchmark, ExtractedQuote, ScopeFlags, ScoreDeduction, TypedJob } from "./types";

// A quote report built from what the homeowner types: no file and no model, so the same
// answers always give the same report. The site never sees the quote, and the wording says so.
// Every sentence here is sold to a buyer. Keep claims general and checkable, with no figures
// that are not in the catalog. Server only: the form must not import this module, or the
// paid wording ships to every browser.

const FIELDS = Object.keys(CHECKLIST_ITEMS) as (keyof ScopeFlags)[];

const ITEMS: Record<keyof ScopeFlags, { why: string; ask: string }> = {
  permit_and_inspection_included: {
    why: "Many cities and counties require a permit and a final inspection when heating or cooling equipment is replaced. If the quote does not say who handles it, the fee and the paperwork can land on you later, or the work may never be inspected.",
    ask: "Who pulls the permit and books the final inspection, and is the fee in this price?",
  },
  manual_j_load_calc_mentioned: {
    why: "Manual J is the industry method for working out what size system a home needs. Without it, the new unit is often sized to match the old one, which can be too big or too small for the house.",
    ask: "Did you run a Manual J load calculation for my home, and can I have a copy?",
  },
  labor_warranty_stated: {
    why: "Manufacturer warranties usually cover parts, not the installer's labor. If the quote gives no labor warranty length, you may be billed for labor on a repair even while the parts are covered.",
    ask: "How long is your labor warranty, and will you write it on the quote?",
  },
  parts_warranty_stated: {
    why: "Parts and compressor coverage differs by brand and model. If the terms are not written down, you cannot check what is covered or compare this bid with another one.",
    ask: "What are the parts and compressor warranty terms for the exact models you are quoting?",
  },
  warranty_registrar_stated: {
    why: "Some manufacturers give their longest parts coverage only if the equipment is registered soon after it is installed. If the quote names nobody, registration can be missed.",
    ask: "Who registers the equipment with the manufacturer, by what date, and will I get the confirmation?",
  },
  line_set_plan_specified: {
    why: "The refrigerant lines between the indoor and outdoor units can be replaced or reused. Either can be right, but the quote should say which, because replacing them later is an extra cost.",
    ask: "Are you replacing the refrigerant lines or reusing them, and if reusing, how will you clean and test them?",
  },
  electrical_work_specified: {
    why: "New equipment can need a different breaker, disconnect or wiring. If electrical work is not listed as included, it can turn into an added charge on install day.",
    ask: "What electrical work does this price include, and what would cost extra?",
  },
  itemized_labor_vs_materials: {
    why: "One lump sum hides how much you are paying for equipment and how much for labor. That makes two bids hard to compare line by line.",
    ask: "Can you split the price into equipment, labor and other costs?",
  },
  old_unit_disposal_included: {
    why: "The old equipment has to be hauled away, and any refrigerant in it has to be recovered first. If the quote does not say this is included, it can be billed separately.",
    ask: "Does this price include recovering any refrigerant and hauling away the old equipment?",
  },
};

// Worth asking on any quote, whatever the checklist found.
const ALWAYS_ASK = [
  "What are the exact model numbers of every piece of equipment in this quote?",
  "What is the efficiency rating of that equipment (SEER2, HSPF2 or AFUE)?",
  "What is the payment schedule, and how much is due before the work is finished?",
  "When would you start, and how long will the job take?",
  "Who do I call if something fails in the first year, and how fast do you respond?",
  "Will you put any change to this price in writing before doing the extra work?",
];

const FINE_PRINT = [
  "Ask for the manufacturer's written warranty for the exact models quoted, and read what it leaves out.",
  "Ask for every promise made in person to be written on the quote before you sign.",
  "Keep the signed quote, the permit record and the warranty registration confirmation together.",
];

const COMPARE_BIDS = [
  "Same type and size of equipment on every bid.",
  "Exact model numbers and efficiency ratings on every bid.",
  "Same scope on every bid: permit, electrical work, refrigerant lines and removal of the old equipment.",
  "Same warranty lengths for parts and for labor.",
  "Every total includes tax, permit fees and removal.",
];

export function parseJobType(value: unknown): TypedJob | null {
  return typeof value === "string" && Object.hasOwn(JOB_TYPES, value) ? (value as TypedJob) : null;
}

// A box counts only when it arrives as exactly true. Anything else sent with the flags is dropped.
export function parseScopeFlags(value: unknown): ScopeFlags | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sent = value as Record<string, unknown>;
  return Object.fromEntries(FIELDS.map(field => [field, sent[field] === true])) as unknown as ScopeFlags;
}

export interface LocalRange { places: string; low: number; high: number }

const listOf = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

// The city table is keyed by three-digit ZIP areas, and one area can hold several listed cities.
// A ZIP cannot say which of them it is, so the range is the span of every city that matches.
export function localRange(rows: CityCostBenchmark[], zip: string | null, job: TypedJob): LocalRange | null {
  if (!zip) return null;
  const hits = rows.filter(row => row.service_type === job && row.zip_prefixes.includes(zip.slice(0, 3)));
  if (!hits.length) return null;
  const cities = [...new Set(hits.map(row => row.city_display))].sort();
  const states = [...new Set(hits.map(row => row.state_display))].sort();
  return {
    places: `${listOf(cities)}, ${states.join("/")}`,
    low: Math.min(...hits.map(row => row.range_low_usd)),
    high: Math.max(...hits.map(row => row.range_high_usd)),
  };
}

export interface TypedQuote { job: TypedJob; totalUsd: number | null; zip: string | null; flags: ScopeFlags }

const usd = (dollars: number) => "$" + dollars.toLocaleString("en-US");

// States where the typed total sits against the site's own range. It never calls a price fair or unfair.
function priceContext({ job, totalUsd, zip }: TypedQuote, range: LocalRange | null): string {
  if (!zip) return "You did not type a ZIP code, so there is no planning example to compare.";
  if (!range) return `This site has no price benchmark for ${JOB_TYPES[job]} in the ${zip} area. Compare this quote with other written quotes for the same scope.`;
  const benchmark = `The illustrative planning range for ${JOB_TYPES[job]} near ${range.places} is ${usd(range.low)} to ${usd(range.high)} for a standard replacement.`;
  const limits = "We matched only the first three ZIP digits and job type. The example may be far from home and does not reflect verified local prices. It excludes major ductwork and electrical panel upgrades. Compare written bids for the same work.";
  if (totalUsd === null) return `${benchmark} You did not type a total, so there is nothing to compare. ${limits}`;
  const where = totalUsd < range.low ? "below" : totalUsd > range.high ? "above" : "inside";
  return `You typed a total of ${usd(totalUsd)}. ${benchmark} Your total is ${where} that range. ${limits}`;
}

const riskLevel = (points: number) => (points >= 14 ? "high" : points >= 10 ? "medium" : "low");

export function buildTypedAudit(quote: TypedQuote, range: LocalRange | null): {
  extracted: ExtractedQuote; synthesis: AuditSynthesis; score: number; deductions: ScoreDeduction[];
} {
  const asked = askedItems(quote.job);
  // An item this job is not asked about counts as covered, so it is never scored or flagged.
  const flags = Object.fromEntries(FIELDS.map(field => [field, asked.includes(field) ? quote.flags[field] : true])) as unknown as ScopeFlags;
  // The scorer lists deductions heaviest first.
  const { score, deductions } = computeScopeScore(flags);
  return {
    score,
    deductions,
    extracted: {
      job_type: "replacement",
      total_quoted_usd: quote.totalUsd,
      equipment: [],
      scope_flags: flags,
      exclusions_or_fine_print: [],
      ambiguous_line_items: [],
      typed: { job: quote.job, job_label: JOB_TYPES[quote.job] },
    },
    synthesis: {
      free_preview: {
        headline_verdict: deductions.length
          ? `${deductions.length} of ${asked.length} checklist items not found in writing on this quote`
          : `All ${asked.length} checklist items found in writing on this quote`,
        top_2_gaps: deductions.slice(0, 2).map(d => `${CHECKLIST_ITEMS[d.flag]}: not found in writing`),
        benchmark_context: priceContext(quote, range),
      },
      paid_report: {
        full_scope_gaps: deductions.map(d => ({
          item: CHECKLIST_ITEMS[d.flag], why_it_matters: ITEMS[d.flag].why, risk_level: riskLevel(d.points),
        })),
        contractor_questions: [...deductions.map(d => ITEMS[d.flag].ask), ...ALWAYS_ASK],
        warranty_and_fine_print_notes: FINE_PRINT,
        apples_to_apples_checklist: COMPARE_BIDS,
      },
    },
  };
}
