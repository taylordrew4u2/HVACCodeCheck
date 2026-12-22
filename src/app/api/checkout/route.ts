import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) return NextResponse.json({ error: "Stripe unlock will activate once STRIPE_SECRET_KEY is added." }, { status: 500 });

    const { token } = (await req.json()) as { token?: string };
    if (!token) return NextResponse.json({ error: "Missing report token" }, { status: 400 });

    const supabase = getSupabaseAdmin();
    const { data: audit, error } = await supabase.from("quote_audits").select("id, access_token, is_paid").eq("access_token", token).maybeSingle();
    if (error || !audit) return NextResponse.json({ error: "Audit report not found" }, { status: 404 });

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || req.nextUrl.origin;
    if (audit.is_paid) return NextResponse.json({ url: `${siteUrl}/quote-check/report/${token}` });

    const stripe = new Stripe(stripeKey);
    const priceCents = Number(process.env.STRIPE_AUDIT_PRICE_CENTS || "1500");

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: priceCents,
          product_data: {
            name: "Full HVAC Quote Scope Audit & Contractor Verification Script",
            description: "Line-by-line scope omissions, warranty registration checklist, and 6–8 contractor questions.",
          },
        },
      }],
      metadata: { audit_id: audit.id, access_token: audit.access_token },
      success_url: `${siteUrl}/quote-check/report/${audit.access_token}?unlocked=1`,
      cancel_url: `${siteUrl}/quote-check/report/${audit.access_token}`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("Stripe checkout error:", err);
    return NextResponse.json({ error: "Failed to initialize checkout session" }, { status: 500 });
  }
}
