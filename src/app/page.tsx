import Link from "next/link";
import { CodeSearch } from "@/components/CodeSearch";
import { QuoteChecklist } from "@/components/QuoteChecklist";
import { BRAND_CATALOG, serviceLabel, serviceShortLabel } from "@/lib/format";
import { listAllCityBenchmarks, listAllFaultCodes } from "@/lib/supabase";

export default async function HomePage() {
  const [codes, cities] = await Promise.all([listAllFaultCodes(), listAllCityBenchmarks()]);
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  return (
    <div className="space-y-12">
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 lg:col-span-6">
          <span className="inline-block rounded-full bg-slate-200 px-3 py-1 text-xs font-bold uppercase tracking-wider text-slate-700">
            OEM Control Board Lookup + Scope Auditor
          </span>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
            Decode Blinking Furnace &amp; AC Error Codes Before Paying for a $14,000 Swap
          </h1>
          <p className="text-base text-slate-600">
            Look up exact LED blink patterns across major residential HVAC control boards, verify whether a fault is a $20 filter restriction or a critical gas-valve lockout, and audit replacement estimates for missing permits and warranty traps.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {BRAND_CATALOG.map((b) => (
              <Link
                key={b.slug}
                href={`/codes/${b.slug}`}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:border-slate-900"
              >
                {b.name} Codes &rarr;
              </Link>
            ))}
          </div>
          {typedReportsEnabled && (
            <div className="pt-1">
              <Link
                href="/quote-check/audit"
                className="inline-flex items-center rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-sm hover:bg-amber-400"
              >
                Build a private quote scope report &rarr;
              </Link>
            </div>
          )}
        </div>
        <div className="lg:col-span-6">
          <QuoteChecklist />
        </div>
      </section>

      <section id="brands" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-2xl font-bold text-slate-900">Browse by HVAC Manufacturer</h2>
          <Link href="/codes" className="text-sm font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-950">
            Open full code directory &rarr;
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {BRAND_CATALOG.map((b) => {
            const count = codes.filter((c) => c.brand === b.slug).length;
            return (
              <Link
                key={b.slug}
                href={`/codes/${b.slug}`}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-900"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold text-slate-900">{b.name}</h3>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {count} codes
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-600">{b.note}</p>
              </Link>
            );
          })}
        </div>
      </section>

      <section id="lookup" className="space-y-4">
        <h2 className="text-2xl font-bold text-slate-900">Instant Fault Code &amp; Blink Lookup</h2>
        <CodeSearch codes={codes} />
      </section>

      <section id="costs" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-2xl font-bold text-slate-900">Regional HVAC Replacement Cost Benchmarks</h2>
          <Link href="/costs" className="text-sm font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-950">
            Compare all {cities.length} regional benchmarks &rarr;
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cities.map((city) => (
            <Link
              key={city.id}
              href={`/costs/${city.service_type}/${city.state_slug}/${city.city_slug}`}
              className="rounded-lg border border-slate-200 bg-white p-4 transition hover:border-slate-800"
            >
              <p className="text-xs font-semibold uppercase text-amber-700">
                {serviceLabel(city.service_type)}
              </p>
              <h3 className="mt-0.5 font-bold text-slate-900">
                {city.city_display}, {city.state_display} &mdash; {serviceShortLabel(city.service_type)}
              </h3>
              <p className="mt-1 text-sm text-slate-600">
                Typical installed range: ${city.range_low_usd.toLocaleString()} &ndash; ${city.range_high_usd.toLocaleString()}
              </p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
