import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteChecklist } from "@/components/QuoteChecklist";
import { PayPerCallBanner } from "@/components/PayPerCallBanner";
import { zipPrefixLabel } from "@/lib/format";
import { getCityBenchmark, listAllCityBenchmarks } from "@/lib/supabase";

interface Props { params: Promise<{ service: string; state: string; city: string }> }

function formatService(slug: string): string {
  if (slug === "ac-replacement") return "Central AC Replacement";
  if (slug === "furnace-replacement") return "Gas Furnace Replacement";
  if (slug === "heat-pump-install") return "Heat Pump Installation";
  return slug.replace(/-/g, " ");
}

// Prerender every city benchmark at build time. The Cloudflare build serves prerendered pages from a read-only cache.
export async function generateStaticParams() {
  return (await listAllCityBenchmarks()).map((row) => ({ service: row.service_type, state: row.state_slug, city: row.city_slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { service, state, city } = await params;
  const row = await getCityBenchmark(service, state, city);
  if (!row) return {};
  const svcTitle = formatService(row.service_type);
  return {
    title: `${svcTitle} Cost in ${row.city_display}, ${row.state_display} (Installed Range & Quote Checklist)`,
    description: `Typical installed ${svcTitle.toLowerCase()} range in ${row.city_display}, ${row.state_display} ($${row.range_low_usd.toLocaleString()}–$${row.range_high_usd.toLocaleString()}), local code/climate cost drivers, and replacement quote checklist.`,
  };
}

export default async function CityCostPage({ params }: Props) {
  const { service, state, city } = await params;
  const row = await getCityBenchmark(service, state, city);
  if (!row) notFound();
  const svcTitle = formatService(row.service_type);
  const midpoint = Math.round((row.range_low_usd + row.range_high_usd) / 2);

  return (
    <div className="space-y-8">
      <nav className="text-sm text-slate-500">
        <Link href="/" className="hover:text-slate-900">Home</Link> / <span>Regional Costs</span> / <span className="font-semibold text-slate-800">{row.city_display}, {row.state_display}</span>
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
            <p className="mt-1 text-2xl font-extrabold text-slate-900">${row.range_high_usd.toLocaleString()}+</p>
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
      <PayPerCallBanner pageSubId={`${row.city_slug}_${row.service_type}`} severity="pro_recommended" />
    </div>
  );
}
