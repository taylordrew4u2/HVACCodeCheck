import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { diagnostic, matchesMode, reconciliationConfig, RETURN_COOKIE, returnId, SITE, UUID, validReturn } from "@/lib/checkout";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

function reply(status: number) {
  return NextResponse.json({ paid: status === 200 }, {
    status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

// No checkout creation, URL release, or client-selected provider identifiers.
// The return cookie is scoped to /quote-check/return, including this endpoint.
export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== "https://" + SITE ||
      req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return reply(403);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Object.keys(body).length !== 1) return reply(403);
  try {
    const db = getSupabaseAdmin();
    let audit;
    if (typeof body.token === "string" && /^[a-f0-9]{48}$/.test(body.token)) {
      const result = await db.rpc("lookup_private_audit", { report_token: body.token })
        .select("id,is_paid").maybeSingle();
      if (result.error) throw result.error;
      audit = result.data;
    } else if (typeof body.ref === "string" && UUID.test(body.ref)) {
      const cookie = req.cookies.get(RETURN_COOKIE + body.ref)?.value ?? "";
      if (returnId(cookie) !== body.ref) return reply(403);
      const result = await db.from("quote_audits").select("id,is_paid,access_token").eq("id", body.ref).maybeSingle();
      if (result.error) throw result.error;
      if (!result.data || !validReturn(cookie, result.data.access_token)) return reply(403);
      audit = result.data;
    }
    if (!audit) return reply(403);
    if (audit.is_paid) return reply(200);

    const config = reconciliationConfig();
    if (!config) return reply(503);
    const { account, live, key } = config;
    const candidates = await db.rpc("hvac_payment_candidates", {
      p_audit: audit.id, p_account: account, p_live: live,
    });
    if (candidates.error || !Array.isArray(candidates.data)) return reply(503);
    const stripe = new Stripe(key, { maxNetworkRetries: 0, timeout: 5000 });
    let paid = false;
    let unavailable = false;
    // Check the current and recent historical bindings, even if a different
    // attempt settled during this request. The ledger records additional payments.
    for (const row of candidates.data.slice(0, 5)) {
      try {
        const sid = row.session_id;
        if (typeof sid !== "string" || !sid || !Number.isSafeInteger(row.amount) ||
            row.amount <= 0 || row.currency !== "usd") throw new Error();
        const session = await stripe.checkout.sessions.retrieve(sid, { expand: ["payment_intent"] });
        if (!matchesMode(session, live) || session.id !== sid || session.metadata?.site_id !== SITE ||
            session.metadata.audit_id !== audit.id || session.mode !== "payment" ||
            session.amount_total !== row.amount || session.currency !== row.currency) throw new Error();
        if (session.status !== "complete") continue;
        const intent = session.payment_intent;
        if (!intent || typeof intent === "string" || !/^pi_[A-Za-z0-9]+$/.test(intent.id) ||
            intent.amount !== row.amount || intent.currency !== row.currency) throw new Error();
        const pending = session.payment_status === "unpaid" && intent.status !== "succeeded";
        if (!pending && (session.payment_status !== "paid" || intent.status !== "succeeded" ||
            intent.amount_received !== row.amount)) throw new Error();
        const { data, error } = await db.rpc("hvac_payment_event", {
          p_kind: pending ? "pending" : "paid", p_audit: audit.id, p_account: account, p_live: live,
          p_amount: row.amount, p_currency: row.currency, p_session: sid, p_intent: intent.id,
        });
        if (error) throw error;
        if (pending && data === "pending") continue;
        if (data === "superseded_paid" || data === "additional_payment") diagnostic(data, sid);
        else if (data !== "fulfilled" && data !== "duplicate") throw new Error();
        paid = true;
      } catch {
        unavailable = true;
        diagnostic("unfulfilled");
      }
    }
    if (paid) return reply(200);
    // Recover a committed write with a lost response, or a racing webhook.
    const latest = await db.from("quote_audits").select("is_paid").eq("id", audit.id).maybeSingle();
    if (latest.error || !latest.data) return reply(503);
    return reply(latest.data.is_paid ? 200 : unavailable ? 503 : 409);
  } catch {
    diagnostic("report_lookup_failed");
    return reply(503);
  }
}
