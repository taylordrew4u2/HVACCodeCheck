import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin, getSupabasePublic } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const wantsCleanup = req.nextUrl.searchParams.get("cleanup") === "1";
  const pub = getSupabasePublic();
  let dbConnected = false;
  if (pub) {
    const { data } = await pub.from("fault_codes").select("id").limit(1);
    dbConnected = Boolean(data?.length);
  }

  let purgedFiles = 0;
  if (wantsCleanup) {
    const cronSecret = process.env.CRON_SECRET;
    const provided = req.headers.get("x-cron-secret");
    if (cronSecret && provided === cronSecret) {
      try {
        const admin = getSupabaseAdmin();
        const { data: list } = await admin.storage.from("quote-uploads").list("tmp", { limit: 100 });
        if (list && list.length > 0) {
          const cutoff = Date.now() - 24 * 60 * 60 * 1000;
          const stalePaths = list.filter((f) => new Date(f.created_at || 0).getTime() < cutoff).map((f) => `tmp/${f.name}`);
          if (stalePaths.length > 0) {
            await admin.storage.from("quote-uploads").remove(stalePaths);
            purgedFiles = stalePaths.length;
          }
        }
      } catch {
        // Ignore storage cleanup errors on health probe
      }
    }
  }

  return NextResponse.json({ ok: true, dbConnected, purgedFiles, ts: new Date().toISOString() });
}
