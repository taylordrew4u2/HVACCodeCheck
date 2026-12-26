import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeSearch } from "@/components/CodeSearch";
import { jsonLd, brandFullLabel, brandShortLabel } from "@/lib/format";
import { listAllFaultCodes, listFaultCodesByBrand } from "@/lib/supabase";

interface Props { params: Promise<{ brand: string }> }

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
  return {
    title: `${brandTitle} HVAC Error Codes and Indicator Patterns`,
    description: `Look up ${brandTitle} HVAC display codes and light patterns, check model references and find out what information to share with a technician.`,
    alternates: { canonical: `/codes/${normalized}` },
  };
}

export default async function BrandCodesPage({ params }: Props) {
  const { brand } = await params;
  const codes = await listFaultCodesByBrand(brand);
  if (!codes.length) notFound();
  const brandTitle = brandShortLabel(brand);
  const fullTitle = brandFullLabel(brand);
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
