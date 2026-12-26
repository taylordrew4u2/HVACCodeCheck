"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BRAND_CATALOG, brandFullLabel, brandShortLabel } from "@/lib/format";
import type { FaultCode } from "@/lib/types";

type Guide = Pick<FaultCode, "brand" | "code_slug" | "code_display" | "board_family" | "equipment_type" | "severity">;

const equipment = { ac: "Central AC", mini_split: "Mini-split", heat_pump: "Heat pump", furnace: "Furnace" };
const pageSize = 6;

function normalize(text: string) {
  return text.toLowerCase()
    .replace(/\b(?:flash(?:es|ing)?|blink(?:s|ing)?)\b/g, "blink")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

export function findGuides<T extends Guide>(codes: T[], query: string, brand: string) {
  const terms = normalize(query).split(" ").filter(t => t && !["code", "error", "light", "times"].includes(t));
  return codes.filter(c => {
    if (brand && c.brand !== brand) return false;
    // A model like ASUH09 / 12 / 15KZAS isn't evidence that the display says 12.
    const words = normalize([c.code_display, c.code_slug, brandFullLabel(c.brand), equipment[c.equipment_type]].join(" ")).split(" ");
    return terms.every(t => words.includes(t));
  });
}

export function HomeLookup({ codes }: { codes: Guide[] }) {
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [browse, setBrowse] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const active = !!(query.trim() || brand || browse);
  const matches = useMemo(() => active ? findGuides(codes, query, brand) : [], [active, codes, query, brand]);

  function update(text: string, manufacturer: string) {
    setQuery(text);
    setBrand(manufacturer);
    setLimit(pageSize);
    setBrowse(false);
  }

  function submit() {
    setBrowse(true);
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: "nearest" });
    });
  }

  return (
    <>
      <section id="lookup" className="lookup-hero">
        <div className="lookup-wrap">
          <h1>What does my HVAC error code mean?</h1>
          <p>Enter the code on your display or the number of times the light blinks.</p>
          <form role="search" action="/codes" onSubmit={event => { event.preventDefault(); submit(); }}>
            <label>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="10.5" cy="10.5" r="7.5" /><path d="m16 16 5 5" />
              </svg>
              <input type="search" ref={input} aria-label="Error code or blink pattern" placeholder="Code or blink pattern"
                autoComplete="off" autoCorrect="off" spellCheck={false} value={query} onChange={e => update(e.target.value, brand)} />
            </label>
            <select aria-label="Filter by brand" value={brand} onChange={e => update(query, e.target.value)}>
              <option value="">All brands</option>
              {BRAND_CATALOG.map(b => <option key={b.slug} value={b.slug}>{b.name}</option>)}
            </select>
            <button type="submit">
              Find code
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7" /></svg>
            </button>
          </form>
          <div className="lookup-examples">
            Try
            {["Carrier 33", "5 blinks", "E250"].map(example => (
              <button type="button" key={example} onClick={() => { update(example, ""); submit(); }}>{example}</button>
            ))}
          </div>
        </div>
      </section>
      {active && (
        <section className="lookup-wrap lookup-results" aria-label="Search results">
          <div className="flex items-center justify-between gap-3">
            <h2 ref={title} tabIndex={-1} aria-live="polite">
              {matches.length ? matches.length + (matches.length === 1 ? " matching guide" : " matching guides") : "No matching code yet"}
            </h2>
            <button onClick={() => { update("", ""); input.current?.focus(); }}>Clear</button>
          </div>
          <p>{matches.length ? "Match the brand and model on your unit before opening a guide." : (
            <>Check the spelling, try just the code with All brands selected, or <Link href="/codes">browse all codes</Link>.</>
          )}</p>
          {matches.slice(0, limit).map(c => (
            <Link key={c.brand + "/" + c.code_slug} href={"/codes/" + c.brand + "/" + c.code_slug} prefetch={false} className="guide-result">
              <b>{c.code_display}</b>
              <span>
                <strong>{brandShortLabel(c.brand)} · {equipment[c.equipment_type]}</strong>
                <small>{c.board_family || "Check your model number"}</small>
                {c.board_family && c.severity === "critical_safety" && (
                  <span className="text-sm font-bold text-red-800">Critical safety lockout</span>
                )}
              </span>
              <span aria-hidden="true">→</span>
            </Link>
          ))}
          {matches.length > limit && <button onClick={() => setLimit(limit + pageSize)}>Show more results</button>}
        </section>
      )}
    </>
  );
}
