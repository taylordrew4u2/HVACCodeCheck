import Link from "next/link";
import { CodeSearch } from "@/components/CodeSearch";
import { listAllFaultCodes } from "@/lib/supabase";

export default async function NotFound() {
  // Next includes the not-found boundary on successful routes too. Only pass searchable fields.
  const codes = (await listAllFaultCodes()).map(
    ({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity }) =>
      ({ id, brand, board_family, equipment_type, code_display, code_slug, meaning, severity }),
  );
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  return (
    <div className="site-page">
      <section className="site-hero">
        <nav aria-label="Breadcrumb"><Link href="/">Home</Link> / <span aria-current="page">404</span></nav>
        <h1>Page or Fault Code Not Found</h1>
        <p>Search all {codes.length} HVAC fault codes and blink patterns, or choose your brand below.</p>
      </section>
      <div className="site-content">
        <CodeSearch codes={codes} />
        <section className="site-card">
          <h2>Looking for something else?</h2>
          <div className="site-actions mt-4">
            <Link href="/codes" className="site-button">Browse all error codes</Link>
            <Link href="/costs" className="site-button-secondary">Cost examples</Link>
            <Link href="/quote-check" className="site-button-secondary">Quote checklist</Link>
            {typedReportsEnabled && (
              <Link href="/quote-check/audit" className="site-button-secondary" prefetch={false}>Private quote report</Link>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
