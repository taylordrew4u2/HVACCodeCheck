import type { SeverityTier } from "./types";

// Display helpers shared by the catalog pages.

export const BRAND_CATALOG = [
  { slug: "carrier", name: "Carrier", shortName: "Carrier", note: "58-Series 2-digit LED & Mini-Split codes" },
  { slug: "trane", name: "Trane", shortName: "Trane", note: "S8X/S9V2 blink patterns & ComfortLink alerts" },
  { slug: "goodman", name: "Goodman / Amana", shortName: "Goodman", note: "GMEC96 flash counts & ComfortBridge codes" },
  { slug: "lennox", name: "Lennox", shortName: "Lennox", note: "SureLight E-codes & iComfort inverter alerts" },
  { slug: "rheem", name: "Rheem / Ruud", shortName: "Rheem", note: "7-segment numeric furnace & EcoNet codes" },
  { slug: "york", name: "York / Coleman", shortName: "York", note: "Affinity & TM9V red/amber LED flash codes" },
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
  return prefixes.map((prefix) => `${prefix}xx`).join(", ");
}

// Body of a <script type="application/ld+json"> tag. Escaping "<" keeps catalog text from closing the tag.
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
