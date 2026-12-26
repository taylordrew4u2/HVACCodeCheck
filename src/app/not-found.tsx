import Link from "next/link";
import { CodeSearch } from "@/components/CodeSearch";
import { BRAND_CATALOG } from "@/lib/format";
import { listAllFaultCodes } from "@/lib/supabase";

export default async function NotFound() {
  // Next includes the not-found boundary on successful routes too. Only pass searchable fields.
  const codes = (await listAllFaultCodes()).map(
    ({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity }) =>
      ({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity }),
  );
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wider text-amber-900">
          404 &bull; Page Not Found
        </span>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-slate-950">
          Page or Fault Code Not Found
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-600 sm:text-base">
          That URL does not match a published guide. Search all {codes.length} HVAC fault codes and blink patterns below, or choose a brand or browse regional cost examples.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/codes"
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            Browse All Error Codes
          </Link>
          <Link
            href="/costs"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:border-slate-900"
          >
            Regional Cost Examples
          </Link>
          <Link
            href="/quote-check"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:border-slate-900"
          >
            Quote Scope Checklist
          </Link>
          {typedReportsEnabled && (
            <Link
              href="/quote-check/audit"
              className="rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              Build a Scope Report &rarr;
            </Link>
          )}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-slate-900">Search by Brand, Code, or Blink Count</h2>
        <CodeSearch codes={codes} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">Browse Manufacturer Directories</h2>
        <div className="flex flex-wrap gap-2">
          {BRAND_CATALOG.map((brand) => (
            <Link
              key={brand.slug}
              href={`/codes/${brand.slug}`}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:border-slate-900"
            >
              {brand.shortName} Codes &rarr;
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
