import { CostFinder } from "@/components/CostFinder";
import type { Metadata } from "next";
import Link from "next/link";
import { jsonLd, serviceLabel, zipPrefixLabel } from "@/lib/format";
import { listAllCityBenchmarks } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "Regional HVAC Replacement Cost Benchmarks (Installed Ranges)",
  description:
    "Installed residential Central AC, Gas Furnace, and Heat Pump replacement price ranges across 20 US metro benchmarks, local cost drivers, and scope checklist.",
  alternates: { canonical: "/costs" },
};

const SERVICE_GROUPS = [
  {
    slug: "ac-replacement",
    summary: "Standard split or rooftop package cooling change-outs before major duct redesign or main panel upgrades.",
  },
  {
    slug: "furnace-replacement",
    summary: "High-efficiency condensing and standard gas furnace replacements including venting, combustion, and altitude/NOx rules.",
  },
  {
    slug: "heat-pump-install",
    summary: "Ducted inverter, cold-climate, and dual-fuel heat pump installations with local utility and AHRI matching considerations.",
  },
] as const;

export default async function RegionalCostsDirectoryPage() {
  const cities = await listAllCityBenchmarks();
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Regional HVAC Replacement Cost Benchmarks",
    url: `${siteUrl}/costs`,
    description:
      "Installed residential Central AC, Gas Furnace, and Heat Pump replacement cost benchmarks and local code drivers across 20 US metro areas.",
  };

  return (
    <div className="space-y-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />

      <div className="space-y-2">
        <nav className="text-sm text-slate-500">
          <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
          <span className="font-semibold text-slate-800">Regional Costs</span>
        </nav>
        <h1 className="text-3xl font-extrabold text-slate-950">
          Regional HVAC Replacement Cost Benchmarks
        </h1>
        <p className="max-w-3xl text-sm text-slate-600 sm:text-base">
          Review typical installed price ranges for standard residential equipment change-outs by metro area and job type, along with the local climate, altitude, and building-code factors that move quotes.
        </p>
      </div>

      <CostFinder cities={cities} />

      {SERVICE_GROUPS.map((group) => {
        const rows = cities.filter((c) => c.service_type === group.slug);
        if (!rows.length) return null;
        return (
          <section key={group.slug} id={group.slug} className="space-y-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">{serviceLabel(group.slug)}</h2>
              <p className="mt-1 text-sm text-slate-600">{group.summary}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((city) => {
                const midpoint = Math.round((city.range_low_usd + city.range_high_usd) / 2);
                return (
                  <Link
                    key={city.id}
                    href={`/costs/${city.service_type}/${city.state_slug}/${city.city_slug}`}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-900"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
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
                        Midpoint benchmark: ${midpoint.toLocaleString()}
                      </p>
                    </div>
                    {city.key_price_drivers[0] && (
                      <p className="mt-3 line-clamp-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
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
