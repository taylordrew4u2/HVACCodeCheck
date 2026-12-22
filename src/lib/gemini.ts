import { GoogleGenAI } from "@google/genai";
import { AuditSynthesis, CityCostBenchmark, ExtractedQuote, ScoreDeduction } from "./types";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY environment variable");
  return new GoogleGenAI({ apiKey });
}

const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    job_type: { type: "string", enum: ["repair", "replacement", "maintenance", "unknown"] },
    total_quoted_usd: { type: ["number", "null"] },
    equipment: {
      type: "array",
      items: {
        type: "object",
        properties: {
          brand: { type: ["string", "null"] },
          model_number: { type: ["string", "null"] },
          tonnage_or_btu: { type: ["string", "null"] },
          efficiency_rating: { type: ["string", "null"] },
        },
        required: ["brand", "model_number", "tonnage_or_btu", "efficiency_rating"],
      },
    },
    scope_flags: {
      type: "object",
      properties: {
        itemized_labor_vs_materials: { type: "boolean" },
        manual_j_load_calc_mentioned: { type: "boolean" },
        permit_and_inspection_included: { type: "boolean" },
        line_set_plan_specified: { type: "boolean" },
        electrical_work_specified: { type: "boolean" },
        old_unit_disposal_included: { type: "boolean" },
        parts_warranty_stated: { type: "boolean" },
        labor_warranty_stated: { type: "boolean" },
        warranty_registrar_stated: { type: "boolean" },
      },
      required: [
        "itemized_labor_vs_materials",
        "manual_j_load_calc_mentioned",
        "permit_and_inspection_included",
        "line_set_plan_specified",
        "electrical_work_specified",
        "old_unit_disposal_included",
        "parts_warranty_stated",
        "labor_warranty_stated",
        "warranty_registrar_stated",
      ],
    },
    exclusions_or_fine_print: { type: "array", items: { type: "string" } },
    ambiguous_line_items: { type: "array", items: { type: "string" } },
  },
  required: ["job_type", "total_quoted_usd", "equipment", "scope_flags", "exclusions_or_fine_print", "ambiguous_line_items"],
};

const SYNTHESIS_JSON_SCHEMA = {
  type: "object",
  properties: {
    free_preview: {
      type: "object",
      properties: {
        headline_verdict: { type: "string" },
        top_2_gaps: { type: "array", items: { type: "string" } },
        benchmark_context: { type: "string" },
      },
      required: ["headline_verdict", "top_2_gaps", "benchmark_context"],
    },
    paid_report: {
      type: "object",
      properties: {
        full_scope_gaps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item: { type: "string" },
              why_it_matters: { type: "string" },
              risk_level: { type: "string", enum: ["high", "medium", "low"] },
            },
            required: ["item", "why_it_matters", "risk_level"],
          },
        },
        contractor_questions: { type: "array", items: { type: "string" } },
        warranty_and_fine_print_notes: { type: "array", items: { type: "string" } },
        apples_to_apples_checklist: { type: "array", items: { type: "string" } },
      },
      required: ["full_scope_gaps", "contractor_questions", "warranty_and_fine_print_notes", "apples_to_apples_checklist"],
    },
  },
  required: ["free_preview", "paid_report"],
};

export async function extractQuoteFromMedia(base64Data: string, mimeType: string): Promise<ExtractedQuote> {
  const ai = getGeminiClient();
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const prompt = "You are an HVAC quote data-extraction engine. Read the uploaded contractor estimate and return ONLY valid JSON matching the requested schema. Never invent missing specs; use null when a field is not explicitly stated on the quote, and mark any scope_flags boolean false unless explicitly confirmed in writing.";

  const response = await ai.models.generateContent({
    model,
    contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { data: base64Data, mimeType } }] }],
    config: { temperature: 0.1, responseMimeType: "application/json", responseJsonSchema: EXTRACTION_JSON_SCHEMA },
  });

  if (!response.text) throw new Error("Gemini Pass 1 returned empty text");
  return JSON.parse(response.text) as ExtractedQuote;
}

export async function synthesizeQuoteAudit(params: {
  extracted: ExtractedQuote;
  scopeScore: number;
  deductions: ScoreDeduction[];
  benchmark: CityCostBenchmark | null;
  zipCode?: string | null;
  homeSqft?: number | null;
}): Promise<AuditSynthesis> {
  const ai = getGeminiClient();
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  const contextPayload = JSON.stringify({
    extracted_quote: params.extracted,
    deterministic_scope_score: params.scopeScore,
    missing_scope_deductions: params.deductions,
    user_zip_code: params.zipCode ?? null,
    user_home_sqft: params.homeSqft ?? null,
    regional_cost_benchmark: params.benchmark
      ? {
          city: `${params.benchmark.city_display}, ${params.benchmark.state_display}`,
          service_type: params.benchmark.service_type,
          typical_range_usd: [params.benchmark.range_low_usd, params.benchmark.range_high_usd],
          regional_drivers: params.benchmark.key_price_drivers,
        }
      : "No exact metro match; note general US residential installation variables without inventing local rates.",
  }, null, 2);

  const systemInstruction = `You are an independent residential HVAC buyer's advocate auditing an extracted quote.
Rules:
1. Never claim the quoted price is definitively "fair" or "a ripoff" — explain the assumptions behind the provided regional range and what on-site factors move price.
2. Flag every false value in scope_flags as a concrete scope gap and explain in plain English how that omission can create surprise change orders or comfort issues.
3. Never guarantee federal tax credits or utility rebates; instruct the homeowner which utility or AHRI equipment specs to verify locally.
4. Provide 6 to 8 pointed contractor verification questions covering Manual J sizing, copper line-set handling, permits/inspections, AHRI model matching, and who registers the 10-year manufacturer parts warranty.`;

  const response = await ai.models.generateContent({
    model,
    contents: `${systemInstruction}

Audit Input JSON:
${contextPayload}`,
    config: { temperature: 0.2, responseMimeType: "application/json", responseJsonSchema: SYNTHESIS_JSON_SCHEMA },
  });

  if (!response.text) throw new Error("Gemini Pass 2 returned empty text");
  return JSON.parse(response.text) as AuditSynthesis;
}
