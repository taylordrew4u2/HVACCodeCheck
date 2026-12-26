import { quoteComparison } from "@/lib/quote-comparisons";
import { reportOptions } from "@/lib/report-options";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteChecklist } from "@/components/QuoteChecklist";
import { jsonLd, serviceLabel, zipPrefixLabel } from "@/lib/format";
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
  const comparison = quoteComparison(row);
  return {
    title: comparison?.title ?? `${svcTitle} Cost Example for ${row.city_display}, ${row.state_display}`,
    description: comparison?.description ?? `Explore an illustrative ${svcTitle} planning range for ${row.city_display}, ${row.state_display}. Compare written bids with a checklist and questions for installers.`,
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
  const comparison = quoteComparison(row);
  const heading = comparison
    ? `${svcTitle} Cost in ${row.city_display}, ${row.state_display}`
    : `${svcTitle} Cost Example for ${row.city_display}, ${row.state_display}`;
  const midpoint = Math.round((row.range_low_usd + row.range_high_usd) / 2);
  const reports = reportOptions();

  const sameCityOtherService = allBenchmarks.filter(
    (b) => b.city_slug === row.city_slug && b.state_slug === row.state_slug && b.service_type !== row.service_type
  );
  const sameStateOtherCity = allBenchmarks.filter(
    (b) => b.state_slug === row.state_slug && b.city_slug !== row.city_slug
  );
  const related = [...sameCityOtherService, ...sameStateOtherCity].slice(0, 6);

  const rangeQuestion = "What does this planning range cover?";
  const rangeAnswer = `This illustrative range of $${row.range_low_usd.toLocaleString("en-US")} to $${row.range_high_usd.toLocaleString("en-US")} assumes a standard residential installation. It excludes major ductwork and electrical panel upgrades. We have no verified local bid data behind these figures.`;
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
    <div className="site-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link> / <Link href="/costs">Cost examples</Link> / <span aria-current="page">{row.city_display}, {row.state_display}</span>
        </nav>
        <h1>{heading}</h1>
        <p>Sample installed price range</p>
        <div className="mt-1 text-3xl font-bold tracking-tight text-[#ffbf4c] sm:text-4xl">
          ${row.range_low_usd.toLocaleString("en-US")} – ${row.range_high_usd.toLocaleString("en-US")}
        </div>
        <div className="mt-2 text-sm text-slate-200">
          Range midpoint ${midpoint.toLocaleString("en-US")}. These figures are illustrative and use no verified local bid data.
        </div>
        <div className="site-actions mt-5">
          <a className="site-button" href="#compare">Check my quote ↓</a>
          <Link href="/costs" className="site-button-secondary">Find another area</Link>
        </div>
      </section>

      <div className="site-content">
        <div className="grid gap-5 md:grid-cols-2">
          <section className="site-card">
            <h2 className="text-xl font-bold tracking-tight">{rangeQuestion}</h2>
            <p className="mt-3 text-[#506573]">{rangeAnswer}</p>
            <div className="mt-5 border-t border-slate-200 pt-4 text-sm">
              <p className="font-semibold">ZIP Prefixes {zipPrefixLabel(row.zip_prefixes)}</p>
              <p className="mt-1 text-[#506573]">
                ZIP matches use only the first three digits. These groups can include homes far from {row.city_display}.
                Available services vary by prefix.
              </p>
            </div>
          </section>
          <section className="site-card">
            <h2 className="text-xl font-bold tracking-tight">{installerQuestion}</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-[#506573] marker:text-amber-700">
              {row.key_price_drivers.map((driver, idx) => <li key={idx}>{driver}</li>)}
            </ul>
            <p className="mt-4 text-sm text-[#506573]">Ask for the length of the labor warranty in writing.</p>
          </section>
        </div>

        <div id="compare" className="scroll-mt-5">
          <QuoteChecklist reports={reports} />
        </div>
        <section className="site-card space-y-3">
          <h2>{comparison?.question ?? "Comparing two estimates?"}</h2>
          {comparison && (
            <>
              <p className="text-[#506573]">{comparison.example}</p>
              <blockquote className="border-l-4 border-[#ffb331] pl-4">
                <strong className="mb-1 block text-sm">Ask the installer</strong>
                “{comparison.request}”
              </blockquote>
            </>
          )}
          <p>Print a blank worksheet to compare costs and coverage side by side.</p>
          <div className="site-actions">
            <Link href="/quote-check" className="site-link">Get the quote comparison worksheet →</Link>
            {reports && <Link href="/quote-check/audit" prefetch={false} className="site-link">Start a separate private report</Link>}
          </div>
        </section>

        {related.length > 0 && (
          <section>
            <h2 className="mb-4 text-xl font-bold tracking-tight">More cost examples in {row.state_display}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {related.map(b => (
                <Link key={b.id} href={`/costs/${b.service_type}/${b.state_slug}/${b.city_slug}`} prefetch={false}
                  className="rounded-xl border border-[#d9e1e4] bg-white p-4 hover:border-[#506573]">
                  <strong>{b.city_display}, {b.state_display} →</strong>
                  <p className="text-sm text-[#506573]">{serviceLabel(b.service_type)}</p>
                  <p className="mt-2 font-semibold">${b.range_low_usd.toLocaleString("en-US")} – ${b.range_high_usd.toLocaleString("en-US")}</p>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
