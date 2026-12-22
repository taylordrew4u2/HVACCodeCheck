import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sessionConflict, diagnostic, matchesMode, SITE, UUID, webhookConfig } from "@/lib/checkout";

export const runtime = "nodejs";
const received = () => NextResponse.json({ received: true });
const retry = () => NextResponse.json({ error: "Payment processing unavailable" }, { status: 503 });

export async function POST(req: NextRequest) {
  // Stopping sales must not strand customers whose sessions are still settling.
  const config = webhookConfig();
  if (!config) {
    diagnostic("stripe_identity");
    return retry();
  }
  const sig = req.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "Missing signature" }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(await req.text(), sig, config.secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded" &&
      event.type !== "checkout.session.async_payment_failed")
    return received();
  const session = event.data?.object;
  // Shared-account traffic, including unmarked legacy sessions, has no
  // authority here. Legacy cases are reconciled outside this endpoint.
  const failed = event.type === "checkout.session.async_payment_failed";
  if (session?.metadata?.site_id !== SITE) return received();
  // Stripe Event.account denotes Connect origin, not the direct destination
  // owner. This handler supports neither connected nor organization contexts.
  if (event.object !== "event" || "account" in event || "context" in event ||
      event.livemode !== config.live || !matchesMode(session, config.live)) {
    diagnostic("stripe_identity");
    return retry();
  }
  const id = session.metadata.audit_id;
  if (typeof id !== "string" || !UUID.test(id) || typeof session.id !== "string" || !session.id || session.mode !== "payment" ||
      session.status !== "complete" || session.currency !== "usd" ||
      !Number.isSafeInteger(session.amount_total) || !session.amount_total || session.amount_total < 0) {
    diagnostic("invalid_payment", session.id);
    return retry();
  }

  const expanded = typeof session.payment_intent === "object" ? session.payment_intent : null;
  if (expanded && (expanded.currency !== session.currency || expanded.amount !== session.amount_total ||
      (session.payment_status === "paid" && (expanded.status !== "succeeded" || expanded.amount_received !== session.amount_total)) ||
      (session.payment_status === "unpaid" && expanded.status === "succeeded"))) {
    diagnostic("terminal_conflict", session.id);
    return retry();
  }
  const pending = event.type === "checkout.session.completed" && session.payment_status === "unpaid";
  if (!pending && session.payment_status !== (failed ? "unpaid" : "paid")) {
    diagnostic("terminal_conflict", session.id);
    return retry();
  }
  const intent = typeof session.payment_intent === "string" ? session.payment_intent : expanded?.id;
  if (!pending && (!intent || !/^pi_[A-Za-z0-9]+$/.test(intent))) {
    diagnostic("invalid_payment", session.id);
    return retry();
  }

  try {
    const db = getSupabaseAdmin();
    if (await sessionConflict(db, id, session.id)) return retry();
    // One RPC serializes the binding lookup, evidence, payment, entitlement and
    // review decision. Never fall back to the mutable current pointer.
    const { data, error } = await db.rpc("hvac_payment_event", {
      p_kind: pending ? "pending" : failed ? "failed" : "paid",
      p_audit: id, p_account: config.account, p_live: config.live,
      p_amount: session.amount_total, p_currency: session.currency,
      p_session: session.id, p_intent: intent ?? null,
    });
    if (error) throw error;
    switch (data) {
      case "fulfilled": case "duplicate": case "pending": case "failed": case "resolved":
        return received();
      case "superseded_paid": case "additional_payment":
        // Already recorded and queued atomically. Retrying cannot resolve it.
        diagnostic(data, session.id);
        return received();
      case "missing_report": case "session_conflict": case "duplicate_binding":
      case "stripe_identity": case "price_conflict": case "terminal_conflict":
      case "invalid_payment": case "payment_review": case "possible_double_payment":
        diagnostic(data, session.id);
        break;
      default:
        diagnostic("unfulfilled", session.id);
    }
  } catch {
    diagnostic("database_error", session.id);
  }
  return retry();
}
