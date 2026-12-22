import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const expectedSecret = process.env.CALL_POSTBACK_SECRET;
  const providedSecret = req.headers.get("x-postback-secret") || req.nextUrl.searchParams.get("token");
  if (!expectedSecret || providedSecret !== expectedSecret) return NextResponse.json({ error: "Unauthorized postback" }, { status: 401 });

  const network = req.nextUrl.searchParams.get("network") || "marketcall";
  const subid = req.nextUrl.searchParams.get("subid") || null;
  const status = req.nextUrl.searchParams.get("status") || "approved";
  const payoutRaw = req.nextUrl.searchParams.get("payout");
  const payoutUsd = payoutRaw ? Number(payoutRaw) || 0 : 0;

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("call_conversions").insert({ network, subid, payout_usd: payoutUsd, call_status: status });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ logged: true });
}
