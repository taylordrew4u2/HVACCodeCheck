import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { brandShortLabel, equipmentLabel, jsonLd } from "@/lib/format";
import { getFaultCode, listAllFaultCodes, listFaultCodesByBrand } from "@/lib/supabase";
import type { FaultCode } from "@/lib/types";

interface Props { params: Promise<{ brand: string; codeSlug: string }> }

function modelReference(code: FaultCode) {
  const model = code.board_family?.trim();
  const [label, href, ...extra] = code.oem_citation?.split("|").map(part => part.trim()) ?? [];
  if (!model || !label || !href?.startsWith("https://") || extra.length) return null;
  try {
    const url = new URL(href);
    if (url.username || url.password) return null;
    return { model, label, href: url.href };
  } catch {
    return null;
  }
}

const emergency = {
  question: "What if I smell gas or a carbon monoxide alarm sounds?",
  answer: "If you suspect a gas leak or carbon monoxide exposure, or an alarm sounds, get everyone outside to fresh air immediately. Avoid switches, phones and flames near a possible gas leak. Call 911 from a safe distance. Stay out until emergency responders say you can return. Seek immediate medical care for possible carbon monoxide poisoning.",
};

// Only known catalog paths are valid. Serve the complete static 404 for every other path.
export const dynamicParams = false;

// Prerender every fault code at build time. The Cloudflare build serves prerendered pages from a read-only cache.
export async function generateStaticParams() {
  return (await listAllFaultCodes()).map((c) => ({ brand: c.brand, codeSlug: c.code_slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { brand, codeSlug } = await params;
  const code = await getFaultCode(brand, codeSlug);
  if (!code) return {};
  const equipment = `${brandShortLabel(code.brand)} ${equipmentLabel(code.equipment_type)}`;
  const source = modelReference(code);
  return {
    title: `${equipment} code ${code.code_display} | ${source ? "Meaning and safety" : "Model identification"}`,
    description: source
      ? `What ${equipment} code ${code.code_display} means on ${source.model}. See the manufacturer reference and safety guidance.`
      : `What ${equipment} error ${code.code_display} means depends on your model. Learn which details to share with a technician for confirmation.`,
    alternates: { canonical: `/codes/${code.brand}/${code.code_slug}` },
  };
}

export default async function FaultCodeDetailPage({ params }: Props) {
  const { brand, codeSlug } = await params;
  const code = await getFaultCode(brand, codeSlug);
  if (!code) notFound();

  const siblings = (await listFaultCodesByBrand(code.brand)).filter((s) => s.code_slug !== code.code_slug);
  const brandName = brandShortLabel(code.brand);
  const equipment = `${brandName} ${equipmentLabel(code.equipment_type)}`;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";
  const canonicalUrl = `${siteUrl}/codes/${code.brand}/${code.code_slug}`;
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const source = modelReference(code);
  const critical = code.severity === "critical_safety";

  const meaning = {
    question: `What does ${equipment} ${source ? "code" : "error"} ${code.code_display} mean?`,
    answer: source
      ? `This explanation applies to ${source.model}. ${code.meaning}`
      : `We haven’t confirmed a manufacturer reference for this code. The same display can mean different things across ${brandName} models. A technician can match the exact display and model number to the right manual.`,
  };
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      headline: source ? `${brandName} Error Code ${code.code_display}: ${code.meaning}` : meaning.question,
      url: canonicalUrl,
      about: `${equipment} diagnostic code ${code.code_display}`,
      description: meaning.answer,
      ...(source && { citation: { "@type": "CreativeWork", name: source.label, url: source.href } }),
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [meaning, emergency].map(({ question, answer }) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: { "@type": "Answer", text: answer },
      })),
    },
  ];

  return (
    <article className="space-y-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />
      <nav className="text-sm text-slate-500">
        <Link href="/" className="hover:text-slate-900">Home</Link> /{" "}
        <Link href="/codes" className="hover:text-slate-900">Error Codes</Link> /{" "}
        <Link href={`/codes/${code.brand}`} className="hover:text-slate-900">{brandName} Codes</Link> /{" "}
        <span className="font-semibold text-slate-800">{code.code_display}</span>
      </nav>

      <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {critical && <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-900">Critical Safety</span>}
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            {source ? "Model-specific meaning" : "Meaning unconfirmed"}
          </span>
        </div>
        <h1 className="mt-3 text-3xl font-extrabold text-slate-950">{meaning.question}</h1>
        <p className="mt-3 leading-relaxed text-slate-800">{meaning.answer}</p>
        {source && (
          <p className="mt-3 text-sm">
            <a href={source.href} rel="noreferrer" className="font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-950">
              {source.label}
            </a>
          </p>
        )}
      </header>

      <section className="rounded-xl border-2 border-red-300 bg-red-50 p-5 text-red-950">
        <h2 className="text-lg font-extrabold">{emergency.question}</h2>
        <p className="mt-2 leading-relaxed">{emergency.answer}</p>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold underline underline-offset-2">
          <a href="https://www.phmsa.dot.gov/safety-awareness/pipeline/pipeline-leak-recognition-and-what-do">PHMSA gas leak guidance</a>
          <a href="https://www.cpsc.gov/safety-education/safety-guides/carbon-monoxide/carbon-monoxide-fact-sheet">CPSC carbon monoxide guidance</a>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        {critical && (
          <>
            <h2 className="text-xl font-bold text-red-900">Immediate Precautions</h2>
            <p className="mt-2 text-slate-800">Stay clear of the equipment. Do not restart it. Contact a licensed HVAC technician immediately from a safe location.</p>
            <p className="mt-2 text-sm text-slate-700">A Critical Safety Lockout stops operation automatically. A warning alone cannot tell you whether the equipment has stopped or is safe to approach.</p>
          </>
        )}
        <h2 className={`text-xl font-bold text-slate-900 ${critical ? "mt-5" : ""}`}>What to share with a technician</h2>
        <p className="mt-2 text-sm text-slate-700">Once everyone is safe, use what you already saw and any paperwork you have. Leave panels closed and avoid testing or resetting the equipment.</p>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          {code.safe_first_checks.map((step, index) => <li key={index}>{step}</li>)}
        </ul>
        <p className="mt-3 text-sm font-medium text-slate-800">Ask which manual applies to your model and what evidence supports any recommended repair.</p>
      </section>

      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-bold text-slate-900">Comparing a replacement quote?</h2>
        <p className="mt-1 text-sm text-slate-700">Use the nine-item checklist to review permits, equipment sizing, warranty registration and other details in your written quote.</p>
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
          <h2 className="text-lg font-bold text-slate-900">Other {brandName} codes</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {siblings.slice(0, 6).map((s) => (
              <Link key={s.id} href={`/codes/${s.brand}/${s.code_slug}`} className="rounded-lg border border-slate-200 bg-white p-3.5 text-sm hover:border-slate-900">
                <span className="font-bold text-slate-900">{brandName} {s.code_display}</span>
                <p className="mt-1 text-xs text-slate-600">{equipmentLabel(s.equipment_type)}</p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
