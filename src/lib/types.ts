export type SeverityTier = "diy_safe" | "pro_recommended" | "critical_safety";

export interface LikelyPart {
  part: string;
  part_cost_usd: [number, number];
}

export interface FaultCode {
  id: string;
  brand: string;
  board_family: string | null;
  equipment_type: "furnace" | "ac" | "heat_pump" | "mini_split";
  code_display: string;
  code_slug: string;
  meaning: string;
  severity: SeverityTier;
  safe_first_checks: string[];
  likely_parts: LikelyPart[];
  safety_warning: string | null;
  oem_citation: string | null;
}

export interface CityCostBenchmark {
  id: number;
  state_slug: string;
  city_slug: string;
  city_display: string;
  state_display: string;
  zip_prefixes: string[];
  service_type: "ac-replacement" | "furnace-replacement" | "heat-pump-install";
  range_low_usd: number;
  range_high_usd: number;
  key_price_drivers: string[];
}

export interface ScopeFlags {
  itemized_labor_vs_materials: boolean;
  manual_j_load_calc_mentioned: boolean;
  permit_and_inspection_included: boolean;
  line_set_plan_specified: boolean;
  electrical_work_specified: boolean;
  old_unit_disposal_included: boolean;
  parts_warranty_stated: boolean;
  labor_warranty_stated: boolean;
  warranty_registrar_stated: boolean;
}

export interface ExtractedEquipment {
  brand: string | null;
  model_number: string | null;
  tonnage_or_btu: string | null;
  efficiency_rating: string | null;
}

// Job types a homeowner can pick on the typed report form.
export type TypedJob = CityCostBenchmark["service_type"] | "ac-and-furnace";

export interface ExtractedQuote {
  job_type: "repair" | "replacement" | "maintenance" | "unknown";
  total_quoted_usd: number | null;
  equipment: ExtractedEquipment[];
  scope_flags: ScopeFlags;
  exclusions_or_fine_print: string[];
  ambiguous_line_items: string[];
  // Present only when the homeowner typed the answers. The site never saw the quote itself.
  typed?: { job: TypedJob; job_label: string };
}

export interface ScoreDeduction {
  flag: keyof ScopeFlags;
  points: number;
  label: string;
}

export interface AuditSynthesis {
  free_preview: {
    headline_verdict: string;
    top_2_gaps: string[];
    benchmark_context: string;
  };
  paid_report: {
    full_scope_gaps: {
      item: string;
      why_it_matters: string;
      risk_level: "high" | "medium" | "low";
    }[];
    contractor_questions: string[];
    warranty_and_fine_print_notes: string[];
    apples_to_apples_checklist: string[];
  };
}

export interface QuoteAuditRow {
  id: string;
  access_token: string;
  zip_code: string | null;
  home_sqft: number | null;
  extracted_quote: ExtractedQuote;
  audit_result: AuditSynthesis;
  scope_score: number;
  score_deductions: ScoreDeduction[];
  is_paid: boolean;
  expires_at: string | null;
  checkout_attempt?: string | null;
  checkout_reserved_at?: string | null;
  checkout_failed_intent?: string | null;
  checkout_amount?: number | null;
  stripe_session_id: string | null;
  created_at: string;
}
