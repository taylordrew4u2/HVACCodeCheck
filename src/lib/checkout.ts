import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { randomUUID, createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SITE = "hvaccodecheck.com";
export const RETURN_URL = "https://hvaccodecheck.com/quote-check/return";
export const RETURN_COOKIE = "__Secure-hvac-return";
export const TTL = 3600;
export const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// Direct-account snapshots need not contain an account ID. Pin each credential
// separately to an independently verified deployment identity (see tests/checkout.md).
// These pins detect configuration drift, not incorrect initial enrollment.
function matchesPin(kind: "webhook" | "api", secret: string, pin?: string) {
  const account = process.env.STRIPE_EXPECTED_ACCOUNT_ID;
  const mode = process.env.STRIPE_EXPECTED_MODE;
  if (!account || !/^acct_[A-Za-z0-9]+$/.test(account) || (mode !== "live" && mode !== "test") ||
      !pin || !/^[a-f0-9]{64}$/.test(pin)) return false;
  const expected = createHmac("sha256", secret)
    .update(`hvac-stripe-v1:${kind}:${account}:${mode}`).digest();
  return timingSafeEqual(expected, Buffer.from(pin, "hex"));
}

export function webhookConfig() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !matchesPin("webhook", secret, process.env.STRIPE_WEBHOOK_PIN)) return null;
  return { secret, account: process.env.STRIPE_EXPECTED_ACCOUNT_ID!, live: process.env.STRIPE_EXPECTED_MODE === "live" };
}

export function salesConfig() {
  if (process.env.ENABLE_STRIPE_PAYMENTS !== "true" || !webhookConfig()) return null;
  return reconciliationConfig();
}

// Reading an existing purchase requires the enrolled API identity, never a sales switch.
export function reconciliationConfig() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !matchesPin("api", key, process.env.STRIPE_API_PIN)) return null;
  const live = process.env.STRIPE_EXPECTED_MODE === "live";
  if (!(live ? /^(sk|rk)_live_\S+$/ : /^(sk|rk)_test_\S+$/).test(key)) return null;
  return { key, account: process.env.STRIPE_EXPECTED_ACCOUNT_ID!, live };
}

export function newCheckoutsEnabled() {
  return !!salesConfig();
}

export function matchesMode(session: Stripe.Checkout.Session, live: boolean) {
  const intent = session.payment_intent;
  return session.object === "checkout.session" && session.livemode === live &&
    (intent == null || typeof intent === "string" ||
      (intent.object === "payment_intent" && intent.livemode === live));
}

// Commit the read hold before contacting Stripe. A failed observation write must
// leave the hold in place, even if a subsequent snapshot contradicts this one.
export async function readBoundSession(
  db: SupabaseClient, stripe: Stripe, audit: string, account: string, live: boolean,
  amount: number, sessionId: string, expandIntent = false,
) {
  const check = randomUUID();
  async function record(action: "begin" | "finish" | "pending") {
    const { data, error } = await db.rpc("hvac_checkout_read", {
      p_action: action, p_check: check, p_audit: audit, p_account: account,
      p_live: live, p_amount: amount, p_session: sessionId,
    });
    if (error || data !== (action === "begin" ? "started" : "finished"))
      throw new Error("Checkout observation unavailable");
  }

  await record("begin");
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId,
      expandIntent ? { expand: ["payment_intent"] } : {});
  } catch (error) {
    // No response observed. Release only this request's marker and fail closed.
    await record("finish");
    throw error;
  }
  const paid = session.payment_status === "paid";
  if (!matchesMode(session, live) || session.id !== sessionId || session.metadata?.site_id !== SITE ||
      session.metadata.audit_id !== audit || session.mode !== "payment" ||
      session.amount_total !== amount || session.currency !== "usd") {
    if (!paid) await record("finish");
    throw new Error("Invalid checkout binding");
  }
  if (paid) {
    // Checkout retrieval is unexpanded. Keep the hold for independent status
    // recovery or webhook delivery. Never treat a paid label alone as settlement.
    if (!expandIntent) return { session, settled: false };
    const intent = session.payment_intent;
    if (session.status !== "complete" || !intent || typeof intent === "string" ||
        typeof intent.id !== "string" || !/^pi_[A-Za-z0-9]+$/.test(intent.id) ||
        intent.status !== "succeeded" || intent.currency !== "usd" ||
        intent.amount !== amount || intent.amount_received !== amount)
      throw new Error("Unverified paid observation");

    // No finish on a failed, rejected or ambiguous write. The server commits
    // settlement and consumes only this reader in the same transaction.
    const { data, error } = await db.rpc("hvac_settle_checkout_read", {
      p_check: check, p_audit: audit, p_account: account, p_live: live,
      p_amount: amount, p_session: sessionId, p_intent: intent.id,
    });
    if (error) throw error;
    if (data === "superseded_paid" || data === "additional_payment") diagnostic(data, sessionId);
    else if (data !== "fulfilled" && data !== "duplicate") throw new Error("Settlement unavailable");
    return { session, settled: true };
  }
  const pending = session.status === "complete" && session.payment_status === "unpaid";
  await record(pending ? "pending" : "finish");
  return { session, settled: false };
}

export function priceCents(snapshot?: number | null) {
  const cents = snapshot ?? Number(process.env.STRIPE_AUDIT_PRICE_CENTS || "1500");
  if (!Number.isSafeInteger(cents) || cents < 50 || cents > 99999999) throw new Error("Invalid price");
  return cents;
}

// The existing random 192-bit report capability signs a shorter-lived, browser-only
// reference. Neither the token nor this reference is sent to the payment processor.
export function signReturn(id: string, token: string, expires: number) {
  const payload = id + "." + expires;
  const mac = createHmac("sha256", token).update("hvac-return-v1:" + payload).digest("hex");
  return payload + "." + mac;
}

export function returnId(value: string) {
  const [id, expires, mac, ...extra] = value.split(".");
  if (extra.length || !UUID.test(id) || !/^\d{13}$/.test(expires) ||
      !/^[a-f0-9]{64}$/.test(mac) || Number(expires) <= Date.now()) return null;
  return id;
}

export function validReturn(value: string, token: string) {
  const id = returnId(value);
  if (!id) return false;
  const expected = signReturn(id, token, Number(value.split(".")[1]));
  return timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}

// Limit automatic retries to a short window from the original reservation.
// Never refresh this timestamp on retry or infer it for an older attempt.
export const RETRY_WINDOW_MS = 60 * 60 * 1000;

export function withinRetryWindow(timestamp: string | null) {
  const age = Date.now() - Date.parse(timestamp ?? "");
  return age >= 0 && age < RETRY_WINDOW_MS;
}

export function canPurchase(expiresAt: string | null) {
  return Date.parse(expiresAt ?? "") > Date.now();
}

// Cross-check legacy rows as well as modern ones. Only the database index
// serializes competing writers. A zero-row result is never proof of ownership.
export async function sessionConflict(db: SupabaseClient, auditId: string, sessionId: string) {
  const { data, error } = await db.from("quote_audits").select("id")
    .eq("stripe_session_id", sessionId).neq("id", auditId).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return false;
  diagnostic("duplicate_binding", sessionId);
  return true;
}

type Reason = "superseded_paid" | "additional_payment" | "duplicate_binding" | "terminal_conflict" | "payment_review" | "possible_double_payment" | "stripe_identity" | "reservation_review" | "save_uncertain" | "checkout_error" |
  "invalid_payment" | "database_error" | "missing_report" | "session_conflict" |
  "price_conflict" | "unfulfilled" | "report_lookup_failed";

export function diagnostic(reason: Reason, reference?: string) {
  const fingerprint = reference ? createHash("sha256").update(reference).digest("hex").slice(0, 20) : "-";
  console.error("hvac_checkout", reason, fingerprint);
}
