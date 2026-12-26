import type { SeverityTier } from "./types";

// Display helpers shared by the catalog pages.

export const BRAND_CATALOG = [
  { slug: "carrier", name: "Carrier", shortName: "Carrier", note: "58STA furnace indicators, heat pump and ductless alerts" },
  { slug: "trane", name: "Trane", shortName: "Trane", note: "TUH1 and TDH1 blink patterns and S9V2 display codes" },
  { slug: "goodman", name: "Goodman / Amana", shortName: "Goodman", note: "GMS8 furnace flashes and selected digital furnace controls" },
  { slug: "lennox", name: "Lennox", shortName: "Lennox", note: "SLP99DFV gas furnace codes and communicating outdoor units" },
  { slug: "rheem", name: "Rheem", shortName: "Rheem", note: "R96V furnace codes and selected EcoNet alerts" },
  { slug: "york", name: "York", shortName: "York", note: "TM9V and YP9C indicators, heat pumps and mini-splits" },
  { slug: "mitsubishi", name: "Mitsubishi Electric", shortName: "Mitsubishi", note: "MSZ-WR indicator lights and SEZ-KD self-check codes" },
  { slug: "daikin", name: "Daikin", shortName: "Daikin", note: "Indoor and outdoor unit alerts from the SM-TS3 chart" },
  { slug: "fujitsu", name: "Fujitsu", shortName: "Fujitsu", note: "ASUH and ASU series remote and system codes" },
  { slug: "bosch", name: "Bosch", shortName: "Bosch", note: "IDS heat pumps, Climate 5000 and BGH96 furnaces" },
] as const;

export function brandShortLabel(slug: string): string {
  const normalized = slug.toLowerCase();
  const hit = BRAND_CATALOG.find((b) => b.slug === normalized);
  if (hit) return hit.shortName;
  return slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase();
}

export function brandFullLabel(slug: string): string {
  const normalized = slug.toLowerCase();
  const hit = BRAND_CATALOG.find((b) => b.slug === normalized);
  if (hit) return hit.name;
  return slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase();
}

export function equipmentLabel(type: string): string {
  if (type === "ac") return "AC";
  if (type === "mini_split") return "mini-split";
  return type.replace(/_/g, " ");
}

export function serviceLabel(slug: string): string {
  if (slug === "ac-replacement") return "Central AC Replacement";
  if (slug === "furnace-replacement") return "Gas Furnace Replacement";
  if (slug === "heat-pump-install") return "Heat Pump Installation";
  return slug.replace(/-/g, " ");
}

export function serviceShortLabel(slug: string): string {
  if (slug === "ac-replacement") return "Central AC";
  if (slug === "furnace-replacement") return "Gas Furnace";
  if (slug === "heat-pump-install") return "Heat Pump";
  return slug.replace(/-/g, " ");
}

export function severityBadgeMeta(severity: SeverityTier): {
  label: string;
  shortLabel: string;
  cls: string;
  pillCls: string;
} {
  if (severity === "critical_safety") {
    return {
      label: "Critical Safety Lockout",
      shortLabel: "Critical Safety",
      cls: "bg-red-100 text-red-900 border-red-300",
      pillCls: "bg-red-100 text-red-800",
    };
  }
  if (severity === "pro_recommended") {
    return {
      label: "Licensed Tech Recommended",
      shortLabel: "Tech Recommended",
      cls: "bg-amber-100 text-amber-900 border-amber-300",
      pillCls: "bg-amber-100 text-amber-900",
    };
  }
  return {
    label: "DIY-Safe Initial Check",
    shortLabel: "DIY-Safe Check",
    cls: "bg-emerald-100 text-emerald-900 border-emerald-300",
    pillCls: "bg-emerald-100 text-emerald-800",
  };
}

export function zipPrefixLabel(prefixes: string[]): string {
  const sorted = [...new Set(prefixes)].sort();
  const labels: string[] = [];
  for (let start = 0; start < sorted.length;) {
    let end = start;
    while (end + 1 < sorted.length && Number(sorted[end + 1]) === Number(sorted[end]) + 1) end++;
    if (end - start >= 2) labels.push(`${sorted[start]}xx–${sorted[end]}xx`);
    else labels.push(...sorted.slice(start, end + 1).map((prefix) => `${prefix}xx`));
    start = end + 1;
  }
  return labels.join(", ");
}

// Body of a <script type="application/ld+json"> tag. Escaping "<" keeps catalog text from closing the tag.
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
