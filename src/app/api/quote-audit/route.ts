import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { parseQuoteTotal, parseZip } from "@/lib/quote-input";
import { getSupabaseAdmin, listAllCityBenchmarks } from "@/lib/supabase";
import { buildTypedAudit, localRange, parseJobType, parseScopeFlags } from "@/lib/typed-audit";

export const runtime = "nodejs";

// The answer carries a private report link: keep it out of caches and referrers.
const reply = (body: Record<string, string>, status: number) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
});
const blank = (value: unknown) => value === undefined || value === null || value === "";

// Builds a quote report from typed answers. Off unless ENABLE_TYPED_REPORTS is exactly "true".
// The visitor chooses nothing about the stored row except the answers themselves: the link is
// generated here and every report starts unpaid. Payment state belongs to the checkout ledger.
export async function POST(req: NextRequest) {
  if (process.env.ENABLE_TYPED_REPORTS !== "true" || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return reply({ error: "Quote reports are temporarily unavailable." }, 503);
  }
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return reply({ error: "Send the form again from the quote report page." }, 415);
  }
  const text = await req.text().catch(() => "");
  if (text.length > 2000) return reply({ error: "That is more than the form sends. Send the form again." }, 413);
  let input: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) input = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: answered below.
  }
  const job = input && parseJobType(input.jobType);
  const flags = input && parseScopeFlags(input.flags);
  if (!input || !job || !flags) return reply({ error: "Choose what the quote is for and send the form again." }, 400);
  const totalUsd = blank(input.totalUsd) ? null : parseQuoteTotal(input.totalUsd);
  if (totalUsd === null && !blank(input.totalUsd)) return reply({ error: "Enter the total price as a number, like 11500." }, 400);
  const zip = blank(input.zipCode) ? null : parseZip(input.zipCode);
  if (zip === null && !blank(input.zipCode)) return reply({ error: "Enter a 5-digit ZIP code." }, 400);

  try {
    const range = localRange(await listAllCityBenchmarks(), zip, job);
    const { extracted, synthesis, score, deductions } = buildTypedAudit({ job, totalUsd, zip, flags }, range);
    const accessToken = crypto.randomBytes(24).toString("hex");
    const { error } = await getSupabaseAdmin().from("quote_audits").insert({
      access_token: accessToken,
      zip_code: zip,
      home_sqft: null,
      extracted_quote: extracted,
      audit_result: synthesis,
      scope_score: score,
      score_deductions: deductions,
      is_paid: false,
    });
    if (error) throw new Error("save failed");
    return reply({ redirectUrl: `/quote-check/report/${accessToken}` }, 200);
  } catch {
    // No database text or visitor input in the log line.
    console.error("typed_report_save_failed");
    return reply({ error: "Could not save your report. Please try again." }, 500);
  }
}
