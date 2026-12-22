import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const sig = req.headers.get("stripe-signature");
  if (!stripeKey || !webhookSecret || !sig) return NextResponse.json({ error: "Missing webhook configuration" }, { status: 400 });

  const stripe = new Stripe(stripeKey);
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    return NextResponse.json({ error: `Signature verification failed: ${err instanceof Error ? err.message : ""}` }, { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const accessToken = session.metadata?.access_token;
    if (accessToken) {
      const supabase = getSupabaseAdmin();
      await supabase.from("quote_audits").update({ is_paid: true, stripe_session_id: session.id }).eq("access_token", accessToken);
    }
  }
  return NextResponse.json({ received: true });
}
