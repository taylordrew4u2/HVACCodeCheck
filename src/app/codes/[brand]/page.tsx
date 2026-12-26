import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeSearch } from "@/components/CodeSearch";
import { jsonLd, brandFullLabel, brandShortLabel } from "@/lib/format";
import { listAllFaultCodes, listFaultCodesByBrand } from "@/lib/supabase";

interface Props { params: Promise<{ brand: string }> }

// Keep model-specific shortcuts tied to existing furnace entries. A missing
// model match or manual reference must never produce a shortcut.
const furnaceGuides = new Map([
  ["carrier", {
    title: "Carrier Furnace Error Codes & HVAC Lookup",
    description: "Look up Carrier furnace codes by model, including 58STA codes 13, 31 and 33. Filter for AC, heat pump or mini-split displays in the same directory.",
    model: "58STA", slugs: ["code-13", "code-31", "code-33"],
  }],
  ["rheem", {
    title: "Rheem Furnace Error Codes & EcoNet Alerts",
    description: "Match a Rheem furnace display to its model. Browse R96V codes, including 26, and selected EcoNet alerts. Check the reference on each guide.",
    model: "R96V", slugs: ["code-26", "code-33", "code-45"],
  }],
  ["trane", {
    title: "Trane Furnace LED Blink Codes & S9V2 Lookup",
    description: "Find Trane furnace LED blink patterns for TUH1 and TDH1 controls, or look up an S9V2 display code. Match the exact model before using a guide.",
    model: "TUH1 / TDH1", slugs: ["3-blinks", "7-blinks", "9-blinks"],
  }],
  ["goodman", {
    title: "Goodman Furnace Flash Codes & Amana Lookup",
    description: "Browse Goodman GMS8 furnace light codes from one to seven flashes. Find selected Goodman and Amana digital displays by equipment and model.",
    model: "GMS8", slugs: ["1-flash", "4-flashes", "7-flashes"],
  }],
  ["lennox", {
    title: "Lennox Furnace Error Codes & HVAC Lookup",
    description: "Look up Lennox SLP99DFV furnace codes, including E110 and E250, or filter for outdoor equipment. Check each guide against your model.",
    model: "SLP99DFV", slugs: ["e110", "e250"],
  }],
]);

// Only known catalog paths are valid. Serve the complete static 404 for every other path.
export const dynamicParams = false;

// Prerender every brand at build time. The Cloudflare build serves prerendered pages from a read-only cache.
export async function generateStaticParams() {
  const codes = await listAllFaultCodes();
  return Array.from(new Set(codes.map((c) => c.brand)), (brand) => ({ brand }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { brand } = await params;
  const normalized = brand.toLowerCase();
  const brandTitle = brandShortLabel(normalized);
  const guide = furnaceGuides.get(normalized);
  return {
    title: guide?.title ?? `${brandTitle} HVAC Error Codes and Indicator Patterns`,
    description: guide?.description ?? `Look up ${brandTitle} HVAC display codes and light patterns, check model references and find out what information to share with a technician.`,
    alternates: { canonical: `/codes/${normalized}` },
  };
}

export default async function BrandCodesPage({ params }: Props) {
  const { brand } = await params;
  const codes = await listFaultCodesByBrand(brand);
  if (!codes.length) notFound();
  const brandTitle = brandShortLabel(brand);
  const fullTitle = brandFullLabel(brand);
  const guide = furnaceGuides.get(brand);
  const shortcuts = guide ? codes.filter(code =>
    code.equipment_type === "furnace" && guide.slugs.includes(code.code_slug) &&
    code.board_family?.includes(guide.model) && code.oem_citation?.includes("|https://")
  ) : [];
  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";
  const url = `${base}/codes/${brand.toLowerCase()}`;
  const collection = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `${fullTitle} HVAC Error Codes & Blink Patterns`,
    url,
    mainEntity: {
      "@type": "ItemList",
      itemListElement: codes.map((code, i) => ({
        "@type": "ListItem", position: i + 1,
        name: [brandTitle, code.code_display, code.board_family].filter(Boolean).join(" "),
        url: `${url}/${code.code_slug}`,
      })),
    },
  };

  return (
    <div className="site-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(collection) }} />
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link> / <Link href="/codes">Error Codes</Link> / <span aria-current="page">{fullTitle}</span>
        </nav>
        <h1>{fullTitle} error codes and blink patterns</h1>
        <p>Choose the {brandTitle} display or light pattern you saw. Check the model before using a meaning. Different controllers can use the same code.</p>
        {guide && shortcuts.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <strong className="basis-full sm:basis-auto">{guide.model} furnace guides</strong>
            {shortcuts.map(code => (
              <Link key={code.id} href={`/codes/${code.brand}/${code.code_slug}`} prefetch={false}
                className="py-2 font-semibold text-[#ffca6c] underline underline-offset-4 hover:text-white">
                {/^[0-9]+$/.test(code.code_display) ? "Code " : ""}{code.code_display}
              </Link>
            ))}
          </div>
        )}
      </section>
      <div className="site-content">
        <CodeSearch fixedBrand={brand} codes={codes.map(({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity }) =>
          ({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity })
        )} />
        <section className="site-card">
          <h2>Comparing a replacement quote?</h2>
          <p className="mt-2 text-[#506573]">Check what the installer included for permits, sizing and warranties.</p>
          <div className="site-actions mt-4">
            <Link href="/quote-check" className="site-button">Open the quote checklist →</Link>
            {process.env.ENABLE_TYPED_REPORTS === "true" && (
              <Link href="/quote-check/audit" className="site-button-secondary" prefetch={false}>Get a private quote report</Link>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
