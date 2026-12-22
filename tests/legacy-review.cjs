// Offline decision aid for synthetic transition rehearsals only. No database,
// Stripe client, webhook import, token input requirement or write capability.
function reviewLegacy(evidence, session, report) {
  if (!session) return "no candidate";
  if (!evidence || !report || evidence.source !== "independent HVAC checkout record" ||
      !evidence.sessionId || evidence.sessionId !== session.id ||
      !evidence.auditId || evidence.auditId !== report.id ||
      session.metadata?.audit_id !== report.id || session.metadata.site_id != null ||
      !evidence.account || evidence.account !== session.account ||
      typeof evidence.live !== "boolean" || evidence.live !== session.livemode ||
      !Number.isSafeInteger(evidence.amount) || evidence.amount <= 0 ||
      evidence.amount !== session.amount_total || evidence.currency !== "usd" ||
      session.currency !== evidence.currency || session.mode !== "payment" ||
      evidence.uniqueMapping !== true || report.checkout_attempt ||
      (report.stripe_session_id && report.stripe_session_id !== session.id)) return "hold";
  if (report.is_paid === true && report.stripe_session_id === session.id) return "existing access only";
  if (report.is_paid !== false || report.stripe_session_id) return "hold";
  if (session.status !== "complete" || session.payment_status !== "paid") return "monitor";
  if (session.refunded !== false || session.disputed !== false) return "hold";
  return "manual approval required";
}
module.exports = { reviewLegacy };
