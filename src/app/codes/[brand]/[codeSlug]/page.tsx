import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PayPerCallBanner } from "@/components/PayPerCallBanner";
import { brandShortLabel, equipmentLabel, jsonLd, severityBadgeMeta } from "@/lib/format";
import { getFaultCode, listAllFaultCodes, listFaultCodesByBrand } from "@/lib/supabase";

interface Props { params: Promise<{ brand: string; codeSlug: string }> }

// Prerender every fault code at build time. The Cloudflare build serves prerendered pages from a read-only cache.
export async function generateStaticParams() {
  return (await listAllFaultCodes()).map((c) => ({ brand: c.brand, codeSlug: c.code_slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { brand, codeSlug } = await params;
  const code = await getFaultCode(brand, codeSlug);
  if (!code) return {};
  const brandName = brandShortLabel(code.brand);
  return {
    title: `${brandName} Code ${code.code_display}: ${code.meaning} (Causes & Fix)`,
    description: `What ${brandName} ${equipmentLabel(code.equipment_type)} error ${code.code_display} means, safety lockout level, safe first checks, and typical replacement part costs.`,
    alternates: { canonical: `/codes/${code.brand}/${code.code_slug}` },
  };
}

export default async function FaultCodeDetailPage({ params }: Props) {
  const { brand, codeSlug } = await params;
  const code = await getFaultCode(brand, codeSlug);
  if (!code) notFound();

  const siblings = (await listFaultCodesByBrand(code.brand)).filter((s) => s.code_slug !== code.code_slug);
  const brandName = brandShortLabel(code.brand);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";
  const canonicalUrl = `${siteUrl}/codes/${code.brand}/${code.code_slug}`;
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  const severityBadge = severityBadgeMeta(code.severity);

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      headline: `${brandName} Error Code ${code.code_display}: ${code.meaning}`,
      url: canonicalUrl,
      proficiencyLevel: "Beginner",
      about: `${brandName} ${equipmentLabel(code.equipment_type)} diagnostic code ${code.code_display}`,
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: `What does ${brandName} ${equipmentLabel(code.equipment_type)} error ${code.code_display} mean?`,
          acceptedAnswer: {
            "@type": "Answer",
            text: `${brandName} status code ${code.code_display} (${code.board_family || "integrated control"}) indicates: ${code.meaning}.`,
          },
        },
        {
          "@type": "Question",
          name: `Is ${brandName} code ${code.code_display} safe to troubleshoot myself?`,
          acceptedAnswer: {
            "@type": "Answer",
            text: code.severity === "critical_safety"
              ? `${brandName} ${code.code_display} involves a critical combustion or high-voltage safety lockout. ${code.safety_warning || "Shut off equipment and contact a licensed HVAC technician."}`
              : `Safe non-invasive checks include: ${code.safe_first_checks.join("; ")}. Leave internal electrical, gas, or refrigerant testing to a licensed HVAC technician.`,
          },
        },
      ],
    },
  ];

  return (
    <article className="space-y-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <nav className="text-sm text-slate-500">
        <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
        <Link href="/codes" className="hover:text-slate-900">Error Codes</Link> /{" "}
        <Link href={`/codes/${code.brand}`} className="hover:text-slate-900">{brandName} Codes</Link> /{" "}
        <span className="font-semibold text-slate-800">{code.code_display}</span>
      </nav>

      <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-3 py-1 text-xs font-bold ${severityBadge.cls}`}>{severityBadge.label}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase text-slate-700">{equipmentLabel(code.equipment_type)}</span>
          {code.board_family && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">Board: {code.board_family}</span>}
        </div>
        <h1 className="mt-3 text-3xl font-extrabold text-slate-950">{brandName} Code {code.code_display}: {code.meaning}</h1>
        {code.oem_citation && <p className="mt-2 text-xs text-slate-500">Reference source: {code.oem_citation}</p>}
      </header>

      {code.safety_warning && (
        <div className="rounded-xl border-2 border-red-300 bg-red-50 p-5 text-red-950">
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-red-800">Safety Warning</h2>
          <p className="mt-1 text-sm font-medium">{code.safety_warning}</p>
        </div>
      )}

      {code.severity !== "critical_safety" ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-900">Safe Homeowner Checks Before Calling Service</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-700">
            {code.safe_first_checks.map((step, idx) => <li key={idx}>{step}</li>)}
          </ol>
        </section>
      ) : (
        <section className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-900">Immediate Precautions (DIY Repair Not Recommended)</h2>
          <p className="mt-1 text-sm text-slate-600">Because this code involves combustion, flame rollout, or line-voltage safety interlocks, this page leaves out DIY jumpering and disassembly steps. Safe external precautions:</p>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
            {code.safe_first_checks.map((step, idx) => <li key={idx}>{step}</li>)}
          </ul>
        </section>
      )}

      {(code.severity === "pro_recommended" || code.severity === "critical_safety") && (
        <PayPerCallBanner pageSubId={`${code.brand}_${code.code_slug}`} severity={code.severity} />
      )}

      {code.likely_parts.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-900">Common Components Involved (OEM Part Cost Only)</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-4">Component / Check</th>
                  <th className="py-2">Estimated Part Range (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {code.likely_parts.map((p, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 pr-4 font-medium text-slate-800">{p.part}</td>
                    <td className="py-2.5 text-slate-700">{p.part_cost_usd[1] === 0 ? "Inspection item" : `$${p.part_cost_usd[0]} – $${p.part_cost_usd[1]}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-bold text-slate-900">Did a technician pitch a full $10,000+ replacement after seeing {brandName} code {code.code_display}?</h2>
        <p className="mt-1 text-sm text-slate-700">Use the nine-item checklist to see whether your written quote covers permits, equipment sizing, warranty registration, and more. Your answers stay in this tab.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link href="/quote-check" className="inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800">
            Open the quote checklist &rarr;
          </Link>
          {typedReportsEnabled && (
            <Link href="/quote-check/audit" className="inline-block rounded-lg border border-slate-900 bg-white px-4 py-2.5 text-sm font-bold text-slate-900 hover:bg-slate-100">
              Build a private quote scope report &rarr;
            </Link>
          )}
        </div>
      </section>

      {siblings.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">Related {brandName} Control Board Codes</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {siblings.slice(0, 6).map((s) => (
              <Link key={s.id} href={`/codes/${s.brand}/${s.code_slug}`} className="rounded-lg border border-slate-200 bg-white p-3.5 text-sm hover:border-slate-900">
                <span className="font-bold text-slate-900">{brandName} {s.code_display}</span>
                <p className="mt-1 line-clamp-2 text-xs text-slate-600">{s.meaning}</p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
