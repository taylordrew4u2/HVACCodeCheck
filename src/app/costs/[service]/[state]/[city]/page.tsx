import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteChecklist } from "@/components/QuoteChecklist";
import { PayPerCallBanner } from "@/components/PayPerCallBanner";
import { jsonLd, serviceLabel, serviceShortLabel, zipPrefixLabel } from "@/lib/format";
import { getCityBenchmark, listAllCityBenchmarks } from "@/lib/supabase";

interface Props { params: Promise<{ service: string; state: string; city: string }> }

// Prerender every city benchmark at build time. The Cloudflare build serves prerendered pages from a read-only cache.
export async function generateStaticParams() {
  return (await listAllCityBenchmarks()).map((row) => ({ service: row.service_type, state: row.state_slug, city: row.city_slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { service, state, city } = await params;
  const row = await getCityBenchmark(service, state, city);
  if (!row) return {};
  const svcTitle = serviceLabel(row.service_type);
  return {
    title: `${svcTitle} Cost in ${row.city_display}, ${row.state_display} (Installed Range & Quote Checklist)`,
    description: `Typical installed ${svcTitle.toLowerCase()} range in ${row.city_display}, ${row.state_display} ($${row.range_low_usd.toLocaleString()}–$${row.range_high_usd.toLocaleString()}), local code/climate cost drivers, and replacement quote checklist.`,
    alternates: { canonical: `/costs/${row.service_type}/${row.state_slug}/${row.city_slug}` },
  };
}

export default async function CityCostPage({ params }: Props) {
  const { service, state, city } = await params;
  const [row, allBenchmarks] = await Promise.all([
    getCityBenchmark(service, state, city),
    listAllCityBenchmarks(),
  ]);
  if (!row) notFound();
  const svcTitle = serviceLabel(row.service_type);
  const midpoint = Math.round((row.range_low_usd + row.range_high_usd) / 2);
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  const sameCityOtherService = allBenchmarks.filter(
    (b) => b.city_slug === row.city_slug && b.state_slug === row.state_slug && b.service_type !== row.service_type
  );
  const sameStateOtherCity = allBenchmarks.filter(
    (b) => b.state_slug === row.state_slug && b.city_slug !== row.city_slug
  );
  const related = [...sameCityOtherService, ...sameStateOtherCity].slice(0, 6);

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: `How much does ${svcTitle.toLowerCase()} cost in ${row.city_display}, ${row.state_display}?`,
          acceptedAnswer: {
            "@type": "Answer",
            text: `Standard residential ${svcTitle.toLowerCase()} installations in ${row.city_display}, ${row.state_display} (ZIP prefixes ${zipPrefixLabel(row.zip_prefixes)}) typically range from $${row.range_low_usd.toLocaleString()} to $${row.range_high_usd.toLocaleString()}, with a midpoint around $${midpoint.toLocaleString()}, before major ductwork rebuilds or main electrical panel upgrades.`,
          },
        },
        {
          "@type": "Question",
          name: `What local factors affect HVAC replacement quotes in ${row.city_display}?`,
          acceptedAnswer: {
            "@type": "Answer",
            text: row.key_price_drivers.join(" "),
          },
        },
      ],
    },
  ];

  return (
    <div className="space-y-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <nav className="text-sm text-slate-500">
        <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
        <Link href="/costs" className="hover:text-slate-900">Regional Costs</Link> /{" "}
        <span className="font-semibold text-slate-800">{row.city_display}, {row.state_display} ({serviceShortLabel(row.service_type)})</span>
      </nav>
      <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase text-amber-900">
          Regional Price Benchmark &bull; ZIP Prefixes {zipPrefixLabel(row.zip_prefixes)}
        </span>
        <h1 className="mt-3 text-3xl font-extrabold text-slate-950">{svcTitle} Cost in {row.city_display}, {row.state_display}</h1>
        <p className="mt-2 text-slate-600">
          Standard residential change-outs in the {row.city_display} metro area generally fall within the installed range below before major ductwork rebuilds or main electrical service panel upgrades.
        </p>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase text-slate-500">Entry / Builder-Tier Swap</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">${row.range_low_usd.toLocaleString()}</p>
          </div>
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
            <p className="text-xs font-semibold uppercase text-amber-900">Mid-Range Two-Stage / Midpoint</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-950">${midpoint.toLocaleString()}</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase text-slate-500">Variable-Speed / Complex Scope</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-950">${row.range_high_usd.toLocaleString()}+</p>
          </div>
        </div>
      </header>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">Local Factors That Move Quotes in {row.city_display}</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          {row.key_price_drivers.map((driver, idx) => <li key={idx}>{driver}</li>)}
        </ul>
      </section>
      <QuoteChecklist />
      {typedReportsEnabled && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-base font-bold text-slate-900">
            Have a written {row.city_display} HVAC estimate in hand?
          </h2>
          <p className="mt-1 text-sm text-slate-700">
            Enter your quote&apos;s job type, total price, ZIP code, and written scope items to build a private report link with {row.city_display} benchmark context. No document file, name, or email required.
          </p>
          <Link
            href="/quote-check/audit"
            className="mt-3 inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            Build a private quote scope report &rarr;
          </Link>
        </section>
      )}
      <PayPerCallBanner pageSubId={`${row.city_slug}_${row.service_type}`} severity="pro_recommended" />

      {related.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">
            Related {row.state_display} HVAC Replacement Benchmarks
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {related.map((b) => (
              <Link
                key={b.id}
                href={`/costs/${b.service_type}/${b.state_slug}/${b.city_slug}`}
                className="rounded-lg border border-slate-200 bg-white p-3.5 text-sm transition hover:border-slate-900"
              >
                <p className="text-xs font-semibold uppercase text-amber-700">
                  {serviceLabel(b.service_type)}
                </p>
                <p className="mt-0.5 font-bold text-slate-900">
                  {b.city_display}, {b.state_display}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  ${b.range_low_usd.toLocaleString()} &ndash; ${b.range_high_usd.toLocaleString()}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
