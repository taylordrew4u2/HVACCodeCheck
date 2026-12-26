"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { BRAND_CATALOG, brandShortLabel, equipmentLabel, severityBadgeMeta } from "@/lib/format";
import type { FaultCode } from "@/lib/types";

type SearchCode = Pick<FaultCode, "id" | "brand" | "board_family" | "equipment_type" | "code_display" | "code_slug" | "meaning" | "severity">;

const EQUIPMENT_OPTIONS: { value: string; label: string }[] = [
  { value: "all", label: "All equipment" },
  { value: "furnace", label: "Furnace" },
  { value: "ac", label: "Central AC" },
  { value: "heat_pump", label: "Heat pump" },
  { value: "mini_split", label: "Mini-split" },
];

function balancedFeatured(codes: SearchCode[], perBrand = 2): SearchCode[] {
  const picked: SearchCode[] = [];
  for (const b of BRAND_CATALOG) {
    const matches = codes.filter((c) => c.brand === b.slug).slice(0, perBrand);
    picked.push(...matches);
  }
  return picked.length > 0 ? picked : codes.slice(0, 12);
}

export function CodeSearch({
  codes,
  defaultShowAll = false,
}: {
  codes: SearchCode[];
  defaultShowAll?: boolean;
}) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("all");
  const [equipment, setEquipment] = useState("all");

  const trimmed = query.trim().toLowerCase();
  const isFiltering = trimmed.length > 0 || brand !== "all" || equipment !== "all";

  const filtered = useMemo(() => {
    if (!isFiltering && !defaultShowAll) {
      return balancedFeatured(codes, 2);
    }
    const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    return codes.filter((c) => {
      if (brand !== "all" && c.brand !== brand) return false;
      if (equipment !== "all" && c.equipment_type !== equipment) return false;
      if (!tokens.length) return true;
      const haystack = [
        c.brand,
        brandShortLabel(c.brand),
        c.code_display,
        c.code_slug.replace(/-/g, " "),
        c.meaning,
        c.board_family || "",
        equipmentLabel(c.equipment_type),
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [codes, isFiltering, defaultShowAll, trimmed, brand, equipment]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-6">
            <label htmlFor={searchId} className="block text-xs font-bold uppercase tracking-wide text-slate-600">
              Search Error Code, Blink Pattern, or Symptom
            </label>
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Code 33, E250, U4, 5 blinks, flame sensor, pressure switch"
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-bold uppercase tracking-wide text-slate-600">
              Manufacturer
              <select
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="all">All {BRAND_CATALOG.length} brands</option>
                {BRAND_CATALOG.map((b) => (
                  <option key={b.slug} value={b.slug}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-bold uppercase tracking-wide text-slate-600">
              Equipment
              <select
                value={equipment}
                onChange={(e) => setEquipment(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {EQUIPMENT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600" aria-live="polite">
          <span>
            {isFiltering || defaultShowAll
              ? `Showing ${filtered.length} of ${codes.length} code guides`
              : `Showing ${filtered.length} common fault lookups across all ${BRAND_CATALOG.length} brands (${codes.length} total in catalog)`}
          </span>
          {isFiltering ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setBrand("all");
                setEquipment("all");
              }}
              className="font-semibold text-slate-900 underline underline-offset-2 hover:text-amber-700"
            >
              Reset filters
            </button>
          ) : !defaultShowAll ? (
            <Link href="/codes" className="font-semibold text-slate-900 underline underline-offset-2 hover:text-amber-700">
              Browse all {codes.length} fault codes &rarr;
            </Link>
          ) : null}
        </div>
      </div>

      {filtered.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((c) => {
            const sev = severityBadgeMeta(c.severity);
            return (
              <Link
                key={c.id}
                href={`/codes/${c.brand}/${c.code_slug}`}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-900"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase text-slate-500">
                    <span>
                      {brandShortLabel(c.brand)} &bull; {equipmentLabel(c.equipment_type)}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold normal-case ${sev.pillCls}`}>
                      {c.board_family ? c.severity === "diy_safe" ? "Operating status" : sev.shortLabel : "Model match needed"}
                    </span>
                  </div>
                  <p className="mt-1.5 font-bold text-slate-950">
                    {c.code_display} &mdash; {c.meaning}
                  </p>
                </div>
                {c.board_family && (
                  <p className="mt-2 text-xs text-slate-500">{c.board_family}</p>
                )}
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
          No matching diagnostic code found for that filter. Try searching by flash count (for example,{" "}
          <span className="font-semibold text-slate-900">3 flashes</span> or{" "}
          <span className="font-semibold text-slate-900">code 33</span>) or reset filters to browse by manufacturer.
        </div>
      )}
    </div>
  );
}
