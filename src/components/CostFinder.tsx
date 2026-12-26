"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import type { CityCostBenchmark } from "@/lib/types";
import { serviceLabel } from "@/lib/format";

type Example = Omit<CityCostBenchmark, "key_price_drivers">;
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const jobs = ["ac-replacement", "furnace-replacement", "heat-pump-install"];
const examples = ["Los Angeles", "Miami", "85016"];
const normalize = (text: string) => text.toLowerCase().replace(/\./g, "").replace(/[,\s-]+/g, " ").trim();

export function CostFinder({ cities, children }: { cities: Example[]; children?: ReactNode }) {
  const [location, setLocation] = useState("");
  const [quote, setQuote] = useState("");
  const [job, setJob] = useState("");
  const [showAll, setShowAll] = useState(false);

  // Bookmarks to the old service sections now select the matching job.
  useEffect(() => {
    function openService() {
      const service = window.location.hash.slice(1);
      if (!jobs.includes(service)) return;
      setLocation("");
      setJob(service);
      requestAnimationFrame(() => document.getElementById("cost-results")?.focus());
    }
    openService();
    window.addEventListener("hashchange", openService);
    return () => window.removeEventListener("hashchange", openService);
  }, []);

  const query = normalize(location);
  const zip = /^\d/.test(query);
  const invalidZip = zip && !/^\d{5}$/.test(query);
  const active = !!(query || job || showAll);
  const stateOnly = query.length === 2 && cities.some(c => c.state_display.toLowerCase() === query);
  const matches = !active || invalidZip ? [] : cities.filter(c => {
    if (job && job !== c.service_type) return false;
    if (zip) return c.zip_prefixes.includes(query.slice(0, 3));
    if (!query) return true;
    const state = c.state_display.toLowerCase();
    if (stateOnly) return state === query;
    return normalize(c.city_display + " " + state).includes(query)
      || normalize(c.city_display + " " + c.state_slug).includes(query);
  });
  const amount = Number(quote);
  const hasQuote = quote !== "" && Number.isFinite(amount) && amount > 0;

  function find() {
    setShowAll(true);
    requestAnimationFrame(() => document.getElementById("cost-results")?.focus());
  }

  return (
    <>
      <section className="site-hero">
        <nav aria-label="Breadcrumb"><Link href="/">Home</Link> / <span aria-current="page">Cost examples</span></nav>
        <h1>Regional HVAC Replacement Cost Examples</h1>
        <p>Find a sample installed price range for central AC, a gas furnace or a heat pump.</p>
        <noscript><a href="#states" className="mt-4 inline-block underline">Browse all examples by state</a></noscript>
        <form action="#cost-results" role="search" className="mt-6 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          onSubmit={e => { e.preventDefault(); find(); }}>
          <label className="min-w-0 text-sm font-semibold">City, state or ZIP code
            <input className="site-field mt-1 block w-full" id="cost-location" type="search" autoComplete="off"
              placeholder="Miami, FL or 33101" value={location}
              onChange={e => { setLocation(e.target.value); setShowAll(false); }} />
          </label>
          <label className="min-w-0 text-sm font-semibold">Job type
            <select className="site-field mt-1 block w-full" value={job} onChange={e => { setJob(e.target.value); setShowAll(false); }}>
              <option value="">All jobs</option>
              {jobs.map(s => <option key={s} value={s}>{serviceLabel(s)}</option>)}
            </select>
          </label>
          <button className="site-button" type="submit">Find costs →</button>
        </form>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          Try {examples.map(example => (
            <button key={example} className="rounded-full border border-white/40 px-3 py-2 hover:bg-white/10"
              onClick={() => { setLocation(example); setJob(""); find(); }}>{example}</button>
          ))}
        </div>
      </section>

      <div className="site-content">
        <section aria-labelledby="cost-results">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="cost-results" tabIndex={-1} className="scroll-mt-6 text-2xl font-bold tracking-tight" aria-live="polite">
              {active ? matches.length + (matches.length === 1 ? " matching example" : " matching examples") : "How to read these ranges"}
            </h2>
            {active && <button className="site-link" onClick={() => {
              setLocation(""); setJob(""); setQuote(""); setShowAll(false); document.getElementById("cost-location")?.focus();
            }}>Clear filters</button>}
          </div>
          <p className="mt-2 max-w-3xl text-[#506573]">
            These examples assume a standard residential installation and exclude major ductwork and electrical panel upgrades.
            We have no verified local bid data behind these figures.
          </p>
          {(!active || zip) && <p className="mt-2 max-w-3xl text-sm text-[#506573]">
            ZIP matches use only the first three digits. The listed city may be far from your home. Available services vary by prefix.
          </p>}
          {active && !matches.length && <p className="mt-4 font-semibold" role="status">
            {invalidZip ? "Enter a five-digit ZIP code." : zip ? "No published benchmark matches this ZIP and job type." : "No examples match these filters."}
            {" "}Try another city, select All jobs or browse by state below.
          </p>}
          {matches.length > 0 && (
            <>
              <div className="my-5 flex flex-wrap items-end gap-3">
                <label className="min-w-0 text-sm font-semibold">Quote total in dollars (optional)
                  <input className="site-field mt-1 block w-full" type="number" min="0.01" step="0.01" inputMode="decimal"
                    placeholder="e.g. 11500" value={quote} onChange={e => setQuote(e.target.value)} />
                </label>
                <p className="max-w-sm text-sm text-[#506573]">Compare only the same job. Your total stays in this tab.</p>
              </div>
              {quote && !hasQuote && <p className="mb-4 text-sm text-red-800" role="alert">Enter a quote total greater than zero.</p>}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {matches.map(c => {
                  const comparison = amount < c.range_low_usd ? "below" : amount > c.range_high_usd ? "above" : "within";
                  return (
                    <Link key={c.id} className="site-card hover:ring-2 hover:ring-[#506573]" prefetch={false}
                      href={`/costs/${c.service_type}/${c.state_slug}/${c.city_slug}`}>
                      <h3 className="text-lg font-bold">{c.city_display}, {c.state_display}</h3>
                      <p className="text-sm text-[#506573]">{serviceLabel(c.service_type)}</p>
                      <p className="mt-3 text-xl font-bold">{usd.format(c.range_low_usd)} – {usd.format(c.range_high_usd)}</p>
                      {hasQuote && <p className="mt-1 text-sm">Your quote is {comparison} this range.</p>}
                      <span className="site-link mt-3 inline-block text-sm">View example →</span>
                    </Link>
                  );
                })}
              </div>
            </>
          )}
        </section>
        {children}
      </div>
    </>
  );
}
