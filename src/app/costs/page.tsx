import { CostFinder } from "@/components/CostFinder";
import type { Metadata } from "next";
import Link from "next/link";
import { jsonLd, serviceLabel, zipPrefixLabel } from "@/lib/format";
import { listAllCityBenchmarks } from "@/lib/supabase";
import type { CityCostBenchmark } from "@/lib/types";

export const metadata: Metadata = {
  title: "Regional HVAC Replacement Cost Examples — California, Florida & All 50 States",
  description:
    "Explore illustrative planning ranges for central AC, gas furnaces and heat pumps with expanded metro coverage in California and Florida plus all 50 states and DC.",
  alternates: { canonical: "/costs" },
};

const SERVICE_GROUPS = [
  {
    slug: "ac-replacement",
    summary: "Does the bid cover the indoor coil, outdoor unit and refrigerant lines?",
  },
  {
    slug: "heat-pump-install",
    summary: "How much heat can this model deliver on cold days, and does the bid include backup heat?",
  },
  {
    slug: "furnace-replacement",
    summary: "Does the bid include any venting or drainage changes the new furnace needs?",
  },
] as const;

function prioritizeSpotlightStates(rows: CityCostBenchmark[]): CityCostBenchmark[] {
  const rank = (stateSlug: string) =>
    stateSlug === "california" ? 0 : stateSlug === "florida" ? 1 : 2;
  return [...rows].sort((a, b) => {
    const rDiff = rank(a.state_slug) - rank(b.state_slug);
    if (rDiff !== 0) return rDiff;
    const sDiff = a.state_slug.localeCompare(b.state_slug);
    if (sDiff !== 0) return sDiff;
    return a.city_display.localeCompare(b.city_display);
  });
}

export default async function RegionalCostsDirectoryPage() {
  const cities = await listAllCityBenchmarks();
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";
  const caCount = cities.filter((c) => c.state_slug === "california").length;
  const flCount = cities.filter((c) => c.state_slug === "florida").length;

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Regional HVAC Replacement Cost Examples",
    url: `${siteUrl}/costs`,
    description: metadata.description,
  };

  return (
    <div className="space-y-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />

      <div className="space-y-2">
        <nav className="text-sm text-slate-500">
          <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
          <span className="font-semibold text-slate-800">Regional Costs</span>
        </nav>
        <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-900">
          Expanded California ({caCount}) &amp; Florida ({flCount}) Metro Coverage &bull; All 50 States + DC
        </span>
        <h1 className="text-3xl font-extrabold text-slate-950">
          Regional HVAC Replacement Cost Examples
        </h1>
        <p className="max-w-3xl text-sm text-slate-600 sm:text-base">
          Browse {cities.length} illustrative planning examples across all 50 states and Washington, DC—led by deep metro and county guides across California and Florida. These ranges assume standard residential installations and exclude major ductwork and electrical panel upgrades. We have no verified local bid data behind these figures. Use the{" "}
          <Link href="/quote-check" className="font-semibold underline underline-offset-2">printable HVAC quote checklist</Link>{" "}
          to compare what each estimate includes.
        </p>
      </div>

      <CostFinder cities={cities} />

      {SERVICE_GROUPS.map((group) => {
        const rows = prioritizeSpotlightStates(cities.filter((c) => c.service_type === group.slug));
        if (!rows.length) return null;
        return (
          <section key={group.slug} id={group.slug} className="space-y-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">{serviceLabel(group.slug)} ({rows.length} examples)</h2>
              <p className="mt-1 text-sm text-slate-600">{group.summary}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((city) => {
                const midpoint = Math.round((city.range_low_usd + city.range_high_usd) / 2);
                const isSpotlight = city.state_slug === "california" || city.state_slug === "florida";
                return (
                  <Link
                    key={city.id}
                    href={`/costs/${city.service_type}/${city.state_slug}/${city.city_slug}`}
                    className={`flex flex-col justify-between rounded-xl border bg-white p-5 shadow-sm transition hover:border-slate-900 ${
                      isSpotlight ? "border-amber-300" : "border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-lg font-bold text-slate-950">
                          {city.city_display}, {city.state_display}
                        </h3>
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                          ZIP {zipPrefixLabel(city.zip_prefixes)}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-slate-800">
                        ${city.range_low_usd.toLocaleString()} &ndash; ${city.range_high_usd.toLocaleString()}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Range midpoint ${midpoint.toLocaleString()}
                      </p>
                    </div>
                    {city.key_price_drivers[0] && (
                      <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                        {city.key_price_drivers[0]}
                      </p>
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}

      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-bold text-slate-900">
          Have a written HVAC replacement bid in hand?
        </h2>
        <p className="mt-1 text-sm text-slate-700">
          Price ranges only make sense alongside written scope. Use the nine-item browser checklist to check permits, Manual J load sizing, labor warranty length, and refrigerant line plans.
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
