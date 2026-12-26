"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { findGuides } from "@/components/HomeLookup";
import { BRAND_CATALOG, brandFullLabel, brandShortLabel, equipmentLabel, severityBadgeMeta } from "@/lib/format";
import type { FaultCode } from "@/lib/types";

type SearchCode = Pick<FaultCode, "id" | "brand" | "board_family" | "equipment_type" | "code_display" | "code_slug" | "meaning" | "severity">;

const equipmentOptions = [
  { value: "furnace", label: "Furnace" },
  { value: "ac", label: "Central AC" },
  { value: "heat_pump", label: "Heat pump" },
  { value: "mini_split", label: "Mini-split" },
];

// The directory also accepts model names and symptoms. Never turn part of a
// model number into a match for a short display code such as 12 or dF.
export function searchDirectory(codes: SearchCode[], query: string, brand: string, equipment: string) {
  const candidates = codes.filter(c => (!equipment || equipment === c.equipment_type) && (!brand || c.brand === brand));
  if (!query.trim()) return candidates;
  const exact = findGuides(candidates, query, "");
  if (exact.length) return exact;
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length || words.some(w => w.length < 3 || /^\d+$/.test(w))) return [];
  return candidates.filter(c => {
    const text = [brandFullLabel(c.brand), c.meaning, c.board_family, equipmentLabel(c.equipment_type)].join(" ").toLowerCase();
    return words.every(w => w.length > 3 && !/\d/.test(w)
      ? text.includes(w)
      : text.split(/[^a-z0-9]+/).includes(w));
  });
}

function GuideList({ codes }: { codes: SearchCode[] }) {
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {codes.map(c => {
        const severity = severityBadgeMeta(c.severity);
        return (
          <li key={c.id} className="min-w-0">
            <Link
              href={`/codes/${c.brand}/${c.code_slug}`}
              prefetch={false}
              className="block h-full rounded-2xl border border-[#d9e1e4] bg-white p-5 transition hover:border-[#52788f] hover:shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-lg tracking-tight">{brandShortLabel(c.brand)} {c.code_display}</strong>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${severity.pillCls}`}>
                  {c.board_family ? c.severity === "diy_safe" ? "Operating status" : severity.shortLabel : "Model match needed"}
                </span>
              </div>
              <p className="mt-2 text-sm font-medium text-[#506573]">
                {equipmentLabel(c.equipment_type)}{c.board_family && <> · {c.board_family}</>}
              </p>
              <p className="mt-2 text-[15px] leading-relaxed">{c.meaning}</p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function CodeSearch({
  codes,
  defaultShowAll = false,
  fixedBrand,
}: {
  codes: SearchCode[];
  defaultShowAll?: boolean;
  fixedBrand?: string;
}) {
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("");
  const [equipment, setEquipment] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const filtering = !!(query.trim() || brand || equipment);
  const filtered = useMemo(() => searchDirectory(codes, query, brand, equipment), [codes, query, brand, equipment]);

  function reset() {
    setQuery("");
    setBrand("");
    setEquipment("");
    input.current?.focus();
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <noscript>Live filters require JavaScript. You can still browse the guides below.</noscript>
      <div className="site-card" role="search" aria-label="Filter code guides">
        <div className={`grid grid-cols-2 gap-3 ${fixedBrand ? "md:grid-cols-3" : "md:grid-cols-4"}`}>
          <label className="col-span-2 min-w-0 text-sm font-semibold">
            Code, blink pattern or symptom
            <input ref={input} type="search" value={query} onChange={e => setQuery(e.target.value)}
              autoCorrect="off" autoComplete="off" spellCheck={false}
              placeholder="Try 33 or 5 blinks" className="site-field mt-1.5 w-full" />
          </label>
          {!fixedBrand && (
            <label className="min-w-0 text-sm font-semibold">
              Brand
              <select value={brand} onChange={e => setBrand(e.target.value)} className="site-field mt-1.5 w-full">
                <option value="">All brands</option>
                {BRAND_CATALOG.map(b => <option key={b.slug} value={b.slug}>{b.name}</option>)}
              </select>
            </label>
          )}
          <label className={`min-w-0 text-sm font-semibold ${fixedBrand ? "col-span-2 md:col-span-1" : ""}`}>
            Equipment
            <select value={equipment} onChange={e => setEquipment(e.target.value)} className="site-field mt-1.5 w-full">
              <option value="">All types</option>
              {equipmentOptions.filter(opt => codes.some(c => c.equipment_type === opt.value)).map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-[#506573]">
          <span role="status">{filtering ? `${filtered.length} of ${codes.length} guides` : "Results update as you type."}</span>
          {filtering ? (
            <button type="button" className="site-link" onClick={reset}>
              Reset filters
            </button>
          ) : fixedBrand ? <Link href="/codes" className="site-link">All brands</Link> : null}
        </div>
      </div>

      {filtering || fixedBrand ? (
        filtered.length ? <GuideList codes={filtered} /> : (
          <div className="site-card">
            <h2>No matching guides</h2>
            <p className="mt-2 text-[#506573]">
              Try the code alone or{" "}
              {fixedBrand ? <Link href="/codes" className="site-link">browse all brands</Link> :
                <button type="button" className="site-link" onClick={reset}>browse by brand</button>}.
            </p>
          </div>
        )
      ) : (
        <section className="space-y-3">
          <h2>Browse by brand</h2>
          <div className={defaultShowAll ? "space-y-2" : "site-actions"}>
            {BRAND_CATALOG.map(b => {
              const guides = codes.filter(c => c.brand === b.slug);
              if (!defaultShowAll) {
                return <Link key={b.slug} href={`/codes/${b.slug}`} className="site-button-secondary">{b.name} →</Link>;
              }
              return (
                <details key={b.slug} className="group rounded-2xl border border-[#d9e1e4] bg-white open:bg-[#f0f5f7]">
                  <summary className="flex cursor-pointer items-center gap-3 px-5 py-4 hover:underline">
                    <strong className="mr-auto">{b.name}</strong>
                    <span className="whitespace-nowrap text-sm text-[#506573]">{guides.length} guides</span>
                    <svg className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m5 9 7 7 7-7" /></svg>
                  </summary>
                  <div className="space-y-3 px-4 pb-4">
                    <Link className="site-link" href={`/codes/${b.slug}`}>View all {b.shortName} codes →</Link>
                    <GuideList codes={guides} />
                  </div>
                </details>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
