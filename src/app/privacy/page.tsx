import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How HVACCodeCheck.com handles browser-local quote checklists, private report links, and technical request logs.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-950">Privacy Policy (hvaccodecheck.com)</h1>
        <p className="mt-1 text-sm text-slate-500">Effective Date: December 22, 2026</p>
      </div>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">1. Browser-Only Quote Checklist</h2>
        <p>
          The nine-item HVAC replacement quote checklist on our homepage, regional cost pages, and <code>/quote-check</code> runs locally in your browser tab. Your checkbox selections are not transmitted to our servers, and refreshing or closing the tab clears your answers. When you print or save a checklist PDF through your browser, that copy stays on your device.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">2. Optional Typed Scope Reports &amp; Payments</h2>
        <p>
          If optional typed scope reports are enabled and you submit answers on our report form, we store only the non-personal quote fields you enter (job category, optional dollar total, optional 5-digit ZIP code, and yes/no checklist flags) under a randomly generated private report link. We do not ask for your name, street address, phone number, or contractor paperwork. Private report URLs send <code>noindex</code> and <code>no-referrer</code> headers. If paid report unlocks are enabled, card details are handled directly by Stripe Checkout under Stripe&apos;s privacy policy; we store only pseudonymous Stripe session and payment status identifiers needed to unlock your report.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700">
        <h2 className="text-base font-bold text-slate-900">3. Hosting, Cookies &amp; Call Dispatch</h2>
        <p>
          This site is served over HTTPS through Cloudflare and reads public diagnostic and regional cost catalogs from Supabase. Standard edge security logs (such as IP address, user-agent, and requested path) are processed by our infrastructure providers to deliver pages and block abuse. We do not require user accounts. When checkout return verification is active, a short-lived <code>HttpOnly</code> cookie confirms your return to your report. If third-party technician dispatch numbers are active and you place a phone call, your call is routed directly by the participating service network.
        </p>
      </section>
    </div>
  );
}
