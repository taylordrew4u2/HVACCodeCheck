import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteChecklist } from "@/components/QuoteChecklist";
import { jsonLd, serviceLabel, serviceShortLabel, zipPrefixLabel } from "@/lib/format";
import { getCityBenchmark, listAllCityBenchmarks } from "@/lib/supabase";

interface Props { params: Promise<{ service: string; state: string; city: string }> }

// Only known catalog paths are valid. Serve the complete static 404 for every other path.
export const dynamicParams = false;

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
    title: `${svcTitle} Cost Example for ${row.city_display}, ${row.state_display}`,
    description: `Explore an illustrative ${svcTitle} planning range for ${row.city_display}, ${row.state_display}. Compare written bids with a checklist and questions for installers.`,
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

  const rangeQuestion = "What does this planning range cover?";
  const rangeAnswer = `This illustrative range of $${row.range_low_usd.toLocaleString()} to $${row.range_high_usd.toLocaleString()} assumes a standard residential installation. It excludes major ductwork and electrical panel upgrades. We have no verified local bid data behind these figures.`;
  const installerQuestion = `What should I ask installers in ${row.city_display}?`;
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: rangeQuestion,
          acceptedAnswer: {
            "@type": "Answer",
            text: rangeAnswer,
          },
        },
        {
          "@type": "Question",
          name: installerQuestion,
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
        <span className="inline-block rounded-lg bg-amber-100 px-3 py-1 text-xs font-bold uppercase text-amber-900">
          ZIP Prefixes {zipPrefixLabel(row.zip_prefixes)}
        </span>
        <h1 className="mt-3 text-3xl font-extrabold text-slate-950">{svcTitle} Cost Example for {row.city_display}, {row.state_display}</h1>
        <p className="mt-2 text-sm text-slate-600">
          ZIP matches use only the first three digits. These groups can include homes far from {row.city_display}. Available services vary by prefix.
        </p>
        <h2 className="mt-5 text-xl font-bold text-slate-900">{rangeQuestion}</h2>
        <p className="mt-2 text-slate-600">{rangeAnswer}</p>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase text-slate-500">Lower end</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">${row.range_low_usd.toLocaleString()}</p>
          </div>
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
            <p className="text-xs font-semibold uppercase text-amber-900">Range midpoint</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-950">${midpoint.toLocaleString()}</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase text-slate-500">Upper end</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-950">${row.range_high_usd.toLocaleString()}</p>
          </div>
        </div>
      </header>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">{installerQuestion}</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          {row.key_price_drivers.map((driver, idx) => <li key={idx}>{driver}</li>)}
        </ul>
        <p className="mt-4 text-sm text-slate-700">
          Ask for the length of the labor warranty in writing. Use the{" "}
          <Link href="/quote-check" className="font-semibold underline underline-offset-2">printable quote comparison worksheet</Link>{" "}
          to put two estimates side by side, or check one estimate below.
        </p>
      </section>
      <QuoteChecklist />
      {typedReportsEnabled && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-base font-bold text-slate-900">
            Have a written {row.city_display} HVAC estimate in hand?
          </h2>
          <p className="mt-1 text-sm text-slate-700">
            Enter your job type and scope details to create a private report. If your ZIP prefix and job type match an example, the report includes an illustrative planning range.
          </p>
          <Link
            href="/quote-check/audit"
            className="mt-3 inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            Build a private quote scope report &rarr;
          </Link>
        </section>
      )}

      {related.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">
            Related {row.state_display} HVAC Cost Examples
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
