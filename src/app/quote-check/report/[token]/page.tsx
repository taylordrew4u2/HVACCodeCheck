import { diagnostic } from "@/lib/checkout";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabase";
import { QuoteAuditRow } from "@/lib/types";
import { Report } from "./Report";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your HVAC Quote Scope Audit Report",
  robots: { index: false, follow: false },
};

export default async function QuoteReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let result;
  try {
    result = await getSupabaseAdmin().rpc("lookup_private_audit", { report_token: token }).select("*").maybeSingle();
    if (result.error) throw result.error;
  } catch {
    diagnostic("report_lookup_failed");
    return <p role="alert" className="site-card mx-auto my-10 w-[90%] max-w-xl">Your report is temporarily unavailable. Please retry using this same link.</p>;
  }
  if (!result.data) notFound();

  return <Report audit={result.data as unknown as QuoteAuditRow} />;
}
