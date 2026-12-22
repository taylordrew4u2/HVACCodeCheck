import type { Metadata } from "next";
export const metadata: Metadata = { title: "Privacy Policy" };
export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-extrabold text-slate-950">Privacy Policy (hvaccodecheck.com)</h1>
      <p className="text-sm text-slate-600">Effective Date: December 22, 2026</p>
      <p className="text-sm text-slate-700">
        The quote checklist runs in your browser. We do not receive your checklist answers or request uploaded estimates. Refreshing the page clears your answers.
      </p>
    </div>
  );
}
