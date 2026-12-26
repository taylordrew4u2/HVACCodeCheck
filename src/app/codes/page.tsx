import type { Metadata } from "next";
import Link from "next/link";
import { CodeSearch } from "@/components/CodeSearch";
import { BRAND_CATALOG, jsonLd } from "@/lib/format";
import { listAllFaultCodes } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "HVAC Furnace, AC & Mini-Split Error Codes by Brand (240 Guides)",
  description:
    "Look up 240 residential HVAC control board error codes, LED blink patterns, and ductless inverter alerts across Carrier, Trane, Goodman, Lennox, Rheem, York, Mitsubishi, Daikin, Fujitsu, and Bosch.",
  alternates: { canonical: "/codes" },
};

export default async function AllCodesDirectoryPage() {
  const codes = await listAllFaultCodes();
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "HVAC Control Board Error Code & LED Blink Directory",
    url: `${siteUrl}/codes`,
    description:
      "Diagnostic lookup directory for Carrier, Trane, Goodman, Lennox, Rheem, York, Mitsubishi Electric, Daikin, Fujitsu Halcyon, and Bosch residential furnaces, air conditioners, heat pumps, and mini-splits.",
  };

  return (
    <div className="space-y-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />

      <div className="space-y-2">
        <nav className="text-sm text-slate-500">
          <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
          <span className="font-semibold text-slate-800">Error Codes</span>
        </nav>
        <h1 className="text-3xl font-extrabold text-slate-950">
          HVAC Control Board Error Codes &amp; LED Blink Directory
        </h1>
        <p className="max-w-3xl text-sm text-slate-600 sm:text-base">
          Search {codes.length} codes and indicator patterns from {BRAND_CATALOG.length} manufacturers. Check the model and display on each result. Entries without a confirmed manual match explain which details to take to a technician.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">Jump to Manufacturer Chart</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BRAND_CATALOG.map((b) => {
            const count = codes.filter((c) => c.brand === b.slug).length;
            return (
              <Link
                key={b.slug}
                href={`/codes/${b.slug}`}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-900"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{b.name}</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {count} codes
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">{b.note}</p>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold text-slate-900">Search All Diagnostic Codes</h2>
        <CodeSearch codes={codes} defaultShowAll />
      </section>

      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-bold text-slate-900">
          Comparing a high-dollar system replacement quote after a fault code call?
        </h2>
        <p className="mt-1 text-sm text-slate-700">
          Check your written estimate against nine common scope and warranty omissions—permits, Manual J load sizing, refrigerant line plans, and warranty registration.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link
            href="/quote-check"
            className="inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            Open the quote checklist &rarr;
          </Link>
          {typedReportsEnabled && (
            <Link
              href="/quote-check/audit"
              className="inline-block rounded-lg border border-slate-900 bg-white px-4 py-2.5 text-sm font-bold text-slate-900 hover:bg-slate-100"
            >
              Build a private quote scope report &rarr;
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}
