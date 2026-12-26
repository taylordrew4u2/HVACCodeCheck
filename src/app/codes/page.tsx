import type { Metadata } from "next";
import Link from "next/link";
import { CodeSearch } from "@/components/CodeSearch";
import { BRAND_CATALOG, jsonLd } from "@/lib/format";
import { listAllFaultCodes } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "HVAC Furnace, AC & Mini-Split Error Codes by Brand (240 Guides)",
  description:
    "Look up 240 residential HVAC control board error codes, LED blink patterns, and ductless inverter alerts across Carrier, Trane, Goodman, Lennox, Rheem, York, Mitsubishi, Daikin, Fujitsu, and Bosch.",
  alternates: { canonical: "/codes" },
};

export default async function AllCodesDirectoryPage() {
  const codes = await listAllFaultCodes();
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "HVAC Control Board Error Code & LED Blink Directory",
    url: `${siteUrl}/codes`,
    description:
      "Diagnostic lookup directory for Carrier, Trane, Goodman, Lennox, Rheem, York, Mitsubishi Electric, Daikin, Fujitsu Halcyon, and Bosch residential furnaces, air conditioners, heat pumps, and mini-splits.",
  };

  return (
    <div className="site-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <section className="site-hero">
        <nav aria-label="Breadcrumb">
          <Link href="/">Home</Link> / <span aria-current="page">Error Codes</span>
        </nav>
        <h1>Find your HVAC error code</h1>
        <p>Search {codes.length} guides across {BRAND_CATALOG.length} brands. Match your model before using a code’s meaning.</p>
      </section>
      <div className="site-content">
        <CodeSearch codes={codes.map(({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity }) =>
          ({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity })
        )} defaultShowAll />
        <section className="site-card">
          <h2>Comparing a replacement quote?</h2>
          <p className="mt-2 text-[#506573]">Check what the installer included for permits, sizing and warranties.</p>
          <div className="site-actions mt-4">
            <Link href="/quote-check" className="site-button">Open the quote checklist →</Link>
            {typedReportsEnabled && (
              <Link href="/quote-check/audit" className="site-button-secondary" prefetch={false}>Get a private quote report</Link>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
