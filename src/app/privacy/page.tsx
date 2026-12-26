import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How HVACCodeCheck.com handles browser-local quote checklists, private report links, and technical request logs.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <div className="site-page site-narrow">
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link> / <span aria-current="page">Privacy</span>
        </nav>
        <h1>Privacy Policy</h1>
        <p>Effective December 22, 2026</p>
      </section>
      <div className="site-content site-narrow">
        <section className="site-card space-y-3 leading-relaxed">
          <h2>1. Browser-Only Quote Checklist</h2>
          <p>
            The nine-item HVAC replacement quote checklist on regional cost pages and <Link href="/quote-check" className="site-link">the quote checklist page</Link> runs locally in your browser tab. Your selections stay in this tab until you clear them, refresh, or close the tab. Choosing “Use my answers” lets you review them locally. Only submitting the optional report form sends your answers to our servers. When you print or save a checklist PDF through your browser, that copy stays on your device.
          </p>
        </section>

        <section className="site-card space-y-3 leading-relaxed">
          <h2>2. Optional Typed Scope Reports &amp; Payments</h2>
          <p>
            If optional typed scope reports are enabled and you submit answers on our report form, we store only the non-personal quote fields you enter (job category, optional dollar total, optional 5-digit ZIP code, and yes/no checklist flags) under a randomly generated private report link. We do not ask for your name, street address, phone number, or contractor paperwork. Private report URLs send <code>noindex</code> and <code>no-referrer</code> headers. If paid report unlocks are enabled, card details are handled directly by Stripe Checkout under Stripe&apos;s privacy policy; we store only pseudonymous Stripe session and payment status identifiers needed to unlock your report.
          </p>
        </section>

        <section className="site-card space-y-3 leading-relaxed">
          <h2>3. Hosting &amp; Cookies</h2>
          <p>
            This site is served over HTTPS through Cloudflare and reads public diagnostic and regional cost catalogs from Supabase. Standard edge security logs (such as IP address, user-agent, and requested path) are processed by our infrastructure providers to deliver pages and block abuse. We do not require user accounts. When checkout return verification is active, a short-lived <code>HttpOnly</code> cookie confirms your return to your report.
          </p>
        </section>
      </div>
    </div>
  );
}
