import type { Metadata } from "next";
import { QuoteChecklist } from "@/components/QuoteChecklist";

export const metadata: Metadata = {
  title: "HVAC Replacement Quote Checklist",
  description: "Check your HVAC replacement estimate for missing permits, warranties and scope details.",
};

export default function QuoteCheckPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2 text-center">
        <h1 className="text-3xl font-extrabold text-slate-950">HVAC Replacement Quote Checklist</h1>
        <p className="text-sm text-slate-600">
          Compare estimates side by side by opening a separate tab for each one. No uploads or accounts required.
        </p>
      </div>
      <QuoteChecklist />
    </div>
  );
}
