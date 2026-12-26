"use client";

import { useState } from "react";
import Link from "next/link";
import type { CityCostBenchmark } from "@/lib/types";
import { serviceLabel } from "@/lib/format";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const FL_CA_QUICK_ZIPS = [
  { label: "Los Angeles (90012)", zip: "90012" },
  { label: "Irvine / OC (92618)", zip: "92618" },
  { label: "San Diego (92101)", zip: "92101" },
  { label: "Oakland / East Bay (94612)", zip: "94612" },
  { label: "Sacramento (95814)", zip: "95814" },
  { label: "Palm Springs (92262)", zip: "92262" },
  { label: "Miami (33101)", zip: "33101" },
  { label: "Fort Lauderdale (33301)", zip: "33301" },
  { label: "West Palm Beach (33401)", zip: "33401" },
  { label: "Tampa (33602)", zip: "33602" },
  { label: "Orlando (32801)", zip: "32801" },
  { label: "Naples (34102)", zip: "34102" },
  { label: "Sarasota (34236)", zip: "34236" },
  { label: "Jacksonville (32202)", zip: "32202" },
] as const;

export function CostFinder({ cities }: { cities: CityCostBenchmark[] }) {
  const [zip, setZip] = useState("");
  const [quote, setQuote] = useState("");
  const prefixCount = new Set(cities.flatMap(city => city.zip_prefixes)).size;
  const validZip = /^\d{5}$/.test(zip);
  const matches = validZip ? cities.filter(city => city.zip_prefixes.includes(zip.slice(0, 3))) : [];
  const amount = Number(quote);
  const hasQuote = quote !== "" && Number.isFinite(amount) && amount > 0;
  const showQuickPicks = cities.some(c => c.state_slug === "california" || c.state_slug === "florida");
  const fieldStyle = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2";

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="text-xl font-bold">Find cost examples by ZIP code</h2>
      <p className="text-sm text-slate-600">
        We use only the first three digits to match one of {prefixCount} ZIP prefixes. Some groups span much of a state,
        so the city shown may be far from your home. Available services vary by prefix. Compare your total only with an example for the same job.
      </p>
      {showQuickPicks && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Quick-select high-volume California &amp; Florida markets:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {FL_CA_QUICK_ZIPS.map((preset) => (
              <button
                key={preset.zip}
                type="button"
                onClick={() => setZip(preset.zip)}
                className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                  zip === preset.zip
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-slate-50 text-slate-700 hover:border-slate-900 hover:bg-white"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label>ZIP code<input className={fieldStyle} inputMode="numeric" maxLength={5} autoComplete="postal-code" value={zip} onChange={e => setZip(e.target.value)} /></label>
        <label>Quote total in dollars (optional)<input className={fieldStyle} type="number" min="0.01" step="0.01" value={quote} onChange={e => setQuote(e.target.value)} /></label>
      </div>
      <div aria-live="polite" className="space-y-3">
        {zip && !validZip && <p>Enter a five-digit ZIP code.</p>}
        {quote && !hasQuote && <p>Enter a quote total greater than zero.</p>}
        {validZip && !matches.length && <p>No published benchmark covers this ZIP prefix. Browse the cities below.</p>}
        {matches.map(city => {
          const comparison = amount < city.range_low_usd ? "below" : amount > city.range_high_usd ? "above" : "within";
          return (
            <div key={city.id}>
              <Link className="font-semibold underline" href={`/costs/${city.service_type}/${city.state_slug}/${city.city_slug}`}>
                {serviceLabel(city.service_type)} example for {city.city_display}, {city.state_display}
              </Link>
              <p>Illustrative installed range of {usd.format(city.range_low_usd)}–{usd.format(city.range_high_usd)}. {hasQuote && `Your quote is ${comparison} this range.`}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
