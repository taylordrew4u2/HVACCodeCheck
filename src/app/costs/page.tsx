import { CostFinder } from "@/components/CostFinder";
import type { Metadata } from "next";
import Link from "next/link";
import { jsonLd, serviceLabel } from "@/lib/format";
import { listAllCityBenchmarks } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "Regional HVAC Replacement Cost Examples — California, Florida & All 50 States",
  description:
    "Explore illustrative planning ranges for central AC, gas furnaces and heat pumps with expanded metro coverage in California and Florida plus all 50 states and DC.",
  alternates: { canonical: "/costs" },
};

export default async function RegionalCostsDirectoryPage() {
  const cities = await listAllCityBenchmarks();
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Regional HVAC Replacement Cost Examples",
    url: `${siteUrl}/costs`,
    description: metadata.description,
  };

  // Keep the full directory accessible without JavaScript. Only the searchable fields go to the finder.
  const states = [...new Set(cities.map(c => c.state_slug))].sort();
  return (
    <div className="site-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <CostFinder cities={cities.map(({ id, city_display, city_slug, state_display, state_slug, service_type, zip_prefixes, range_low_usd, range_high_usd }) => ({
        id, city_display, city_slug, state_display, state_slug, service_type, zip_prefixes, range_low_usd, range_high_usd,
      }))}>
        <section className="site-card">
          <h2 className="text-xl font-bold tracking-tight">Already have a written quote?</h2>
          <p className="mt-2 text-[#506573]">Check what the installer includes or compare two estimates side by side.</p>
          <div className="site-actions mt-4">
            <Link href="/quote-check" className="site-button">Check a quote</Link>
            {typedReportsEnabled && (
              <Link href="/quote-check/audit" prefetch={false} className="site-button-secondary">Get a private quote report</Link>
            )}
          </div>
        </section>
        <section aria-labelledby="states">
          <h2 id="states" className="text-2xl font-bold tracking-tight">Browse by state</h2>
          <p className="mb-4 mt-1 text-[#506573]">{cities.length} cost examples across all 50 states and Washington, DC.</p>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {states.map(state => {
              const rows = cities.filter(c => c.state_slug === state).sort((a, b) =>
                a.city_display.localeCompare(b.city_display) || a.service_type.localeCompare(b.service_type));
              const name = state === "district-of-columbia" ? "Washington, DC" :
                state.replace(/-/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
              return (
                <details key={state} className="rounded-xl border border-[#d9e1e4] bg-white">
                  <summary className="cursor-pointer p-4 font-semibold hover:underline">{name} <span className="ml-1 text-sm font-normal text-[#506573]">({rows.length})</span></summary>
                  {rows.map(c => (
                    <Link key={c.id} href={`/costs/${c.service_type}/${c.state_slug}/${c.city_slug}`} prefetch={false}
                      className="block border-t border-slate-200 px-4 py-3 text-sm hover:bg-slate-50">
                      <strong>{c.city_display}</strong>
                      <span className="block text-[#506573]">{serviceLabel(c.service_type)}</span>
                      <span className="font-semibold">${c.range_low_usd.toLocaleString("en-US")} – ${c.range_high_usd.toLocaleString("en-US")} →</span>
                    </Link>
                  ))}
                </details>
              );
            })}
          </div>
        </section>
      </CostFinder>
    </div>
  );
}
