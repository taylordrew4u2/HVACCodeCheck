import { NextRequest, NextResponse } from "next/server";
import { sameSecret } from "@/lib/secrets";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
// call_conversions.payout_usd is NUMERIC(10,2).
const MAX_PAYOUT_USD = 99_999_999.99;

export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams;
  const providedSecret = req.headers.get("x-postback-secret") || query.get("token");
  if (!sameSecret(providedSecret, process.env.CALL_POSTBACK_SECRET)) {
    return NextResponse.json({ error: "Unauthorized postback" }, { status: 401 });
  }

  const payoutRaw = query.get("payout");
  const payoutUsd = payoutRaw ? Number(payoutRaw) : 0;
  if (!Number.isFinite(payoutUsd) || payoutUsd < 0 || payoutUsd > MAX_PAYOUT_USD) {
    return NextResponse.json({ error: "Invalid payout" }, { status: 400 });
  }
  const row = {
    network: (query.get("network") || "marketcall").slice(0, 64),
    subid: query.get("subid")?.slice(0, 128) || null,
    payout_usd: payoutUsd,
    call_status: (query.get("status") || "approved").slice(0, 32),
  };

  let supabase: ReturnType<typeof getSupabaseAdmin>;
  try {
    supabase = getSupabaseAdmin();
  } catch {
    return NextResponse.json({ error: "Call tracking is not configured." }, { status: 503 });
  }
  try {
    const { error } = await supabase.from("call_conversions").insert(row);
    if (!error) return NextResponse.json({ logged: true });
    console.error("call-postback: insert failed", error.code);
  } catch {
    console.error("call-postback: insert failed");
  }
  return NextResponse.json({ error: "Could not record the call." }, { status: 500 });
}
