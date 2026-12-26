import { priceCents } from "./checkout";

// Only the public display price crosses into the checklist. A private report's
// saved price and the checkout API remain authoritative when a customer pays.
export function reportOptions() {
  if (process.env.ENABLE_TYPED_REPORTS !== "true") return undefined;
  const cents = process.env.ENABLE_STRIPE_PAYMENTS === "true" ? priceCents() : null;
  return { price: cents === null ? null : "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0) };
}
