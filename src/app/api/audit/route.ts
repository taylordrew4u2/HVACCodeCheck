import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { extractQuoteFromMedia, synthesizeQuoteAudit } from "@/lib/gemini";
import { computeScopeScore } from "@/lib/scorer";
import { getSupabaseAdmin, matchBenchmarkByZip } from "@/lib/supabase";

export const runtime = "nodejs";
const ALLOWED_MIMES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

export async function POST(req: NextRequest) {
  if (process.env.ENABLE_QUOTE_UPLOADS !== "true" || !process.env.GEMINI_API_KEY || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Quote analysis is temporarily unavailable." }, { status: 503 });
  }
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const zipCode = (formData.get("zipCode") as string | null)?.trim() || null;
    const rawSqft = (formData.get("homeSqft") as string | null)?.trim();
    const homeSqft = rawSqft ? Number(rawSqft) || null : null;

    if (!(file instanceof File)) return NextResponse.json({ error: "Missing uploaded quote file" }, { status: 400 });
    if (!ALLOWED_MIMES.has(file.type)) return NextResponse.json({ error: "Unsupported file format. Upload PDF, JPG, PNG, or WebP." }, { status: 400 });
    if (file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "File exceeds 10 MB limit" }, { status: 400 });

    const bytes = Buffer.from(await file.arrayBuffer());
    const base64Data = bytes.toString("base64");
    const supabase = getSupabaseAdmin();
    // Analyze in memory so there is no raw Supabase object to retain or clean up.
    const extracted = await extractQuoteFromMedia(base64Data, file.type);
    const { score, deductions } = computeScopeScore(extracted.scope_flags);
    const benchmark = await matchBenchmarkByZip(zipCode);
    const synthesis = await synthesizeQuoteAudit({ extracted, scopeScore: score, deductions, benchmark, zipCode, homeSqft });
    const accessToken = crypto.randomBytes(24).toString("hex");

    const { error: dbErr } = await supabase.from("quote_audits").insert({
      access_token: accessToken,
      zip_code: zipCode,
      home_sqft: homeSqft,
      extracted_quote: extracted,
      audit_result: synthesis,
      scope_score: score,
      score_deductions: deductions,
      is_paid: false,
    });
    if (dbErr) throw new Error(`Database save failed: ${dbErr.message}`);

    return NextResponse.json({ accessToken, redirectUrl: `/quote-check/report/${accessToken}` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("429") || msg.toLowerCase().includes("resource_exhausted") || msg.toLowerCase().includes("quota")) {
      return NextResponse.json(
        { error: "Free AI audit queue is momentarily at capacity. Please wait 30 seconds and submit again." },
        { status: 429 }
      );
    }
    return NextResponse.json(
      { error: "Failed to process quote. Please try a clearer image or PDF." },
      { status: 500 }
    );
  }
}
