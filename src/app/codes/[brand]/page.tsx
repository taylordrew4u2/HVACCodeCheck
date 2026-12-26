import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { jsonLd, brandFullLabel, brandShortLabel, equipmentLabel, severityBadgeMeta } from "@/lib/format";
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
    <div className="space-y-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(collection) }} />
      <div>
        <nav className="text-sm text-slate-500">
          <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
          <Link href="/codes" className="hover:text-slate-900">Error Codes</Link> /{" "}
          <span className="font-semibold text-slate-800">{fullTitle}</span>
        </nav>
        <h1 className="mt-2 text-3xl font-extrabold text-slate-950">{fullTitle} HVAC Error Codes &amp; Blink Patterns</h1>
        <p className="mt-2 text-slate-600">
          Choose the {brandTitle} display or light pattern you saw. Check the model before using a meaning. Different controllers can use the same code.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {codes.map((c) => {
          const sev = severityBadgeMeta(c.severity);
          return (
            <Link
              key={c.id}
              href={`/codes/${c.brand}/${c.code_slug}`}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-900"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-extrabold text-slate-950">{brandTitle} {c.code_display}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${sev.pillCls}`}>
                    {c.board_family ? c.severity === "diy_safe" ? "Operating status" : sev.shortLabel : "Model match needed"}
                  </span>
                </div>
                <p className="mt-2 text-sm font-semibold text-slate-800">
                  {c.board_family || "Model match needed"} &bull; {equipmentLabel(c.equipment_type)}
                </p>
              </div>
              <p className="mt-2 text-sm text-slate-700">{c.meaning}</p>
            </Link>
          );
        })}
      </div>
      <section className="space-y-2 rounded-xl border bg-white p-5">
        <h2 className="text-lg font-bold">Comparing a replacement quote?</h2>
        <Link href="/quote-check" className="mr-4 underline">Review the quote checklist</Link>
        {process.env.ENABLE_TYPED_REPORTS === "true" && (
          <Link href="/quote-check/audit" className="underline">Build a private scope report</Link>
        )}
      </section>
    </div>
  );
}
