import { cookies } from "next/headers";
import { diagnostic, RETURN_COOKIE, returnId, UUID, validReturn } from "@/lib/checkout";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { QuoteAuditRow } from "@/lib/types";
import { Report } from "../report/[token]/Report";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function CheckoutReturn({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref: id } = await searchParams;
  const fallback = <p className="site-card mx-auto my-10 w-[90%] max-w-xl">Reopen your original private report link to check your payment.</p>;
  if (typeof id !== "string" || !UUID.test(id)) return fallback;
  const value = (await cookies()).get(RETURN_COOKIE + id)?.value ?? "";
  if (returnId(value) !== id) return fallback;
  let data;
  try {
    const result = await getSupabaseAdmin().from("quote_audits").select("*").eq("id", id).maybeSingle();
    if (result.error) throw result.error;
    data = result.data;
  } catch {
    diagnostic("report_lookup_failed");
    return <p role="alert" className="site-card mx-auto my-10 w-[90%] max-w-xl">Payment status is temporarily unavailable. Refresh shortly. Please avoid paying again.</p>;
  }
  if (!data || !validReturn(value, data.access_token)) return fallback;
  return (
    <>
      {!data.is_paid && <p className="mx-auto mt-6 w-[90%] max-w-[740px] rounded-xl border border-amber-200 bg-amber-50 p-4">If you paid, check your payment status below. You can also reopen your original private link.</p>}
      <Report readOnly audit={data as unknown as QuoteAuditRow} />
    </>
  );
}
