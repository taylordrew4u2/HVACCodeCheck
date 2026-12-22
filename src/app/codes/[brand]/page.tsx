import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { equipmentLabel } from "@/lib/format";
import { listAllFaultCodes, listFaultCodesByBrand } from "@/lib/supabase";

interface Props { params: Promise<{ brand: string }> }
function formatBrand(slug: string): string { return slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase(); }

// Prerender every brand at build time. The Cloudflare build serves prerendered pages from a read-only cache.
export async function generateStaticParams() {
  const codes = await listAllFaultCodes();
  return Array.from(new Set(codes.map((c) => c.brand)), (brand) => ({ brand }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { brand } = await params;
  const brandTitle = formatBrand(brand);
  return {
    title: `${brandTitle} Furnace & AC Error Codes — LED Blink & Fault Chart`,
    description: `Complete diagnostic lookup for ${brandTitle} furnace, air conditioner, and heat pump control board error codes, safe first checks, and part cost ranges.`,
  };
}

export default async function BrandCodesPage({ params }: Props) {
  const { brand } = await params;
  const codes = await listFaultCodesByBrand(brand);
  if (!codes.length) notFound();
  const brandTitle = formatBrand(brand);

  return (
    <div className="space-y-8">
      <div>
        <Link href="/" className="text-sm font-medium text-slate-500 hover:text-slate-900">&larr; All HVAC Brands</Link>
        <h1 className="mt-2 text-3xl font-extrabold text-slate-950">{brandTitle} HVAC Error Codes &amp; Blink Patterns</h1>
        <p className="mt-2 text-slate-600">
          Select your {brandTitle} status LED flash count or display code below for safety severity, safe homeowner checks, and common failing components.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {codes.map((c) => (
          <Link key={c.id} href={`/codes/${c.brand}/${c.code_slug}`} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-900">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-lg font-extrabold text-slate-950">{brandTitle} {c.code_display}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.severity === "critical_safety" ? "bg-red-100 text-red-800" : c.severity === "pro_recommended" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800"}`}>
                  {c.severity.replace("_", " ")}
                </span>
              </div>
              <p className="mt-2 text-sm font-medium text-slate-700">{c.meaning}</p>
            </div>
            <p className="mt-3 text-xs text-slate-500">Board family: {c.board_family || "Standard Integrated Control"} &bull; {equipmentLabel(c.equipment_type)}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
