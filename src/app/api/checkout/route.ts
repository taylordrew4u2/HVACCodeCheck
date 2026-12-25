import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sessionConflict, canPurchase, diagnostic, withinRetryWindow, readBoundSession, matchesMode, salesConfig, priceCents, RETURN_COOKIE, RETURN_URL, signReturn, SITE, TTL } from "@/lib/checkout";

export const runtime = "nodejs";
const fields = "id,is_paid,expires_at,checkout_reserved_at,checkout_failed_intent,stripe_session_id,checkout_attempt,checkout_amount,checkout_currency";
const changed = () => NextResponse.json({ error: "The price has changed. Refresh your report to review it before paying." }, { status: 409 });
const inProgress = () => NextResponse.json({ error: "Checkout is already in progress. Wait a moment, then refresh your report." }, { status: 409 });
const review = () => NextResponse.json({ error: "This payment needs review. Please do not pay again." }, { status: 409 });
const unavailable = () => NextResponse.json({ error: "Checkout temporarily unavailable" }, { status: 503 });

export async function POST(req: NextRequest) {
  const config = salesConfig();
  if (!config) return unavailable();
  const { key, account, live } = config;
  // Use a distinct field for recovery. Older deployments will reject a
  // recovery request as missing its token instead of starting a new sale.
  const body = (await req.json().catch(() => null)) ?? {};
  const resumeOnly = Object.hasOwn(body, "resumeToken");
  const token = resumeOnly ? body.resumeToken : body.token;
  const { expectedCents } = body;
  if ((resumeOnly && Object.hasOwn(body, "token")) || typeof token !== "string" || !/^[a-f0-9]{48}$/.test(token))
    return NextResponse.json({ error: "Invalid report token" }, { status: 400 });

  try {
    const db = getSupabaseAdmin();
    const lookup = await db.rpc("lookup_private_audit", { report_token: token }).select(fields).maybeSingle();
    if (lookup.error) return unavailable();
    let audit = lookup.data;
    if (!audit) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    if (audit.is_paid) return NextResponse.json({ paid: true });
    if (!canPurchase(audit.expires_at))
      return NextResponse.json({ error: "Checkout is closed for this report." }, { status: 410 });
    const amount = priceCents(audit.checkout_amount);
    if (expectedCents !== amount) return changed();
    if (audit.checkout_attempt && (audit.checkout_amount !== amount || audit.checkout_currency !== "usd"))
      return unavailable();
    const auditId = audit.id;
    // OpenNext can bundle Stripe's Node entry point on Workers. Use native
    // fetch and leave retries to the existing, idempotent checkout attempt.
    const stripe = new Stripe(key, {
      httpClient: Stripe.createFetchHttpClient(),
      maxNetworkRetries: 0,
      timeout: 10000,
    });

    type Action = "reserve" | "rotate" | "begin_create" | "inspect" | "bind" | "bind_pending" | "bind_paid" | "release" | "uncertain";
    async function step(action: Action, attempt: string, session: string | null, previous: string | null = null) {
      const { data, error } = await db.rpc("hvac_checkout_step", {
        p_action: action, p_audit: auditId, p_account: account, p_live: live,
        p_amount: amount, p_attempt: attempt, p_session: session, p_previous: previous,
      });
      if (error?.code === "23505") return "duplicate_binding";
      if (error || typeof data !== "string") throw new Error("Checkout decision unavailable");
      return data;
    }

    function stopped(state: string) {
      if (state === "paid") return NextResponse.json({ paid: true });
      if (state === "changed" || state === "read_hold") return inProgress();
      if (state === "duplicate_binding") diagnostic("duplicate_binding");
      if (["review","conflict","duplicate_binding","uncertain","expired"].includes(state)) return review();
      return unavailable();
    }

    async function release(session: Stripe.Checkout.Session, attempt: string) {
      if (session.status !== "open" || session.payment_status !== "unpaid" || !session.url)
        return inProgress();
      // A missing or attached intent leaves settlement uncertain. Keep the binding.
      if (session.payment_intent !== null) return review();
      const { id: sessionId, url } = session;
      if (await sessionConflict(db, auditId, sessionId)) return review();
      const response = NextResponse.json({ url }, { headers: { "Cache-Control": "private, no-store" } });
      response.cookies.set(RETURN_COOKIE + auditId, signReturn(auditId, token, Date.now() + TTL * 1000), {
        httpOnly: true, secure: true, sameSite: "lax", path: "/quote-check/return", maxAge: TTL,
      });
      // Last awaited decision. This cannot recall a link once release commits.
      const state = await step("release", attempt, sessionId);
      return state === "eligible" ? response : stopped(state);
    }

    // Recover only from a fresh, exact binding. Never issue a second create
    // simply because a write returned no rows or its acknowledgement was lost.
    const readBack = async () => {
      const result = await db.from("quote_audits").select(fields).eq("id", auditId).maybeSingle();
      if (result.error || !result.data || result.data.id !== auditId) throw new Error("Checkout state unavailable");
      return result.data;
    };

    async function winner(current: NonNullable<typeof audit>) {
      if (current.is_paid) return NextResponse.json({ paid: true });
      if (!canPurchase(current.expires_at)) return unavailable();
      if (current.checkout_amount !== amount || current.checkout_currency !== "usd") return changed();
      if (!current.checkout_attempt || !current.stripe_session_id || current.checkout_failed_intent)
        return inProgress();
      const state = await step("inspect", current.checkout_attempt, current.stripe_session_id);
      if (state !== "eligible") return stopped(state);
      const { session: bound } = await readBoundSession(db, stripe, auditId, account, live, amount, current.stripe_session_id);
      return await release(bound, current.checkout_attempt);
    }

    // A lost HTTP response may follow a successful binding. Recovery can
    // inspect and release that session, but never reserve, create or rotate.
    if (resumeOnly) {
      if (!audit.stripe_session_id) return NextResponse.json({
        error: "We couldn’t find an open checkout. Refresh your report in a moment. If you paid, check payment status instead of paying again.",
      }, { status: 409 });
      if (await sessionConflict(db, auditId, audit.stripe_session_id)) return review();
      return await winner(audit);
    }

    if (audit.stripe_session_id) {
      if (!audit.checkout_attempt || await sessionConflict(db, auditId, audit.stripe_session_id)) return review();
      const state = await step("inspect", audit.checkout_attempt, audit.stripe_session_id);
      if (state !== "eligible") return stopped(state);
      const { session: previous } = await readBoundSession(db, stripe, auditId, account, live, amount, audit.stripe_session_id);
      if (previous.status === "open") return await release(previous, audit.checkout_attempt);
      // No failure snapshot proves finality. Only rotate a provider-expired,
      // unpaid session explicitly lacking a PaymentIntent and any failure marker.
      if (previous.status !== "expired" || previous.payment_status !== "unpaid" ||
          previous.payment_intent !== null) return review();
    }

    // Reserve once, including the price snapshot. Retries after a timeout use the
    // same Stripe idempotency key, even if the configured price has changed.
    if (!audit.checkout_attempt || audit.stripe_session_id) {
      const attempt = randomUUID();
      const outcome = await step(audit.stripe_session_id ? "rotate" : "reserve", attempt,
        audit.stripe_session_id, audit.checkout_attempt).catch(() => null);
      if (outcome && outcome !== "reserved" && outcome !== "changed") return stopped(outcome);
      const current = await readBack();
      if (current.is_paid) return NextResponse.json({ paid: true });
      if (current.checkout_attempt === audit.checkout_attempt) return unavailable();
      if (current.checkout_attempt !== attempt || current.stripe_session_id) return await winner(current);
      audit = current;
      // A new PostgreSQL timestamp can be slightly ahead of this Worker.
      // Wait only for our own fresh reservation, then enforce both the normal
      // retry window and the database's independent begin_create check.
      const aheadMs = Date.parse(current.checkout_reserved_at ?? "") - Date.now();
      if (aheadMs > 0 && aheadMs <= 2000) {
        await new Promise(resolve => setTimeout(resolve, aheadMs + 10));
      }
    }

    if (audit.checkout_amount !== amount || audit.checkout_currency !== "usd") return changed();
    if (!withinRetryWindow(audit.checkout_reserved_at)) {
      diagnostic("reservation_review", audit.checkout_attempt);
      return NextResponse.json({ error: "Checkout needs review before another payment attempt." }, { status: 409 });
    }
    if (!canPurchase(audit.expires_at)) return unavailable();
    const attempt = audit.checkout_attempt;
    // A fresh per-request marker protects the interval between provider create
    // and binding. The provider key remains stable across retries.
    const check = randomUUID();
    const permission = await step("begin_create", attempt, null, check);
    if (permission === "changed") return await winner(await readBack());
    if (permission !== "eligible") return stopped(permission);
    // Even if the uncertainty write fails, the committed dispatch remains
    // evidence that a create could have reached the processor.
    const uncertain = () => step("uncertain", attempt, null, check).catch(() => null);
    const returnUrl = RETURN_URL + "?ref=" + audit.id;
    const params: Stripe.Checkout.SessionCreateParams = {
      mode: "payment",
      line_items: [{
        quantity: 1,
        price_data: {
          currency: audit.checkout_currency,
          unit_amount: audit.checkout_amount,
          product_data: {
            name: "HVACCodeCheck Full Quote Scope Report",
            description: "Review your quote checklist answers, questions to ask your contractor, warranty notes, and a checklist for comparing bids.",
          },
        },
      }],
      metadata: { site_id: SITE, audit_id: audit.id },
      success_url: returnUrl,
      cancel_url: returnUrl,
    };
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create(params, { idempotencyKey: SITE + ":" + audit.checkout_attempt });
    } catch (error) {
      await uncertain();
      if (error && typeof error === "object" && "code" in error && error.code === "idempotency_key_in_use")
        return await winner(await readBack());
      throw error;
    }

    const signal = session.payment_status === "paid" ? "bind_paid" :
      session.status === "complete" && session.payment_status === "unpaid" ? "bind_pending" : null;
    if (!matchesMode(session, live) || !session.id || session.amount_total !== amount || session.currency !== "usd" ||
        session.mode !== "payment" || session.metadata?.site_id !== SITE ||
        session.metadata.audit_id !== audit.id) {
      if (!signal) await uncertain();
      return unavailable();
    }
    if (await sessionConflict(db, auditId, session.id)) return review();
    const outcome = await step(signal ?? "bind", attempt, session.id, check).catch(() => null);
    // Never clear a completed response's hold on an ambiguous write, and never
    // let a later open/expired retrieval supersede it. A separate verified
    // settlement via the status route or webhook can still grant access.
    if (signal) {
      if (!outcome) {
        diagnostic("save_uncertain", session.id);
        return unavailable();
      }
      return outcome === "bound" ? review() : stopped(outcome);
    }
    if (outcome && outcome !== "bound") return stopped(outcome);
    if (!outcome) {
      let current;
      try {
        current = await readBack();
      } catch {
        await uncertain();
        diagnostic("save_uncertain", session.id);
        return unavailable();
      }
      if (current.is_paid) return NextResponse.json({ paid: true });
      if (current.checkout_attempt !== audit.checkout_attempt || current.stripe_session_id !== session.id) {
        await uncertain();
        diagnostic(current.stripe_session_id ? "session_conflict" : "save_uncertain", session.id);
        return unavailable();
      }
      return await winner(current);
    }
    // Create may have replayed an old response. Preserve the verified binding
    // even on retrieval failure or settlement. Only a fresh read can release a URL.
    const persisted = await readBack();
    if (persisted.checkout_attempt !== audit.checkout_attempt || persisted.stripe_session_id !== session.id)
      return unavailable();
    return await winner(persisted);
  } catch {
    diagnostic("checkout_error");
    return unavailable();
  }
}
