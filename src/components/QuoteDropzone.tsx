"use client";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export function QuoteDropzone() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [zipCode, setZipCode] = useState("");
  const [homeSqft, setHomeSqft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Please select a PDF, JPG, PNG, or WebP photo of your HVAC quote.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("File must be under 10 MB.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (zipCode.trim()) formData.append("zipCode", zipCode.trim());
      if (homeSqft.trim()) formData.append("homeSqft", homeSqft.trim());

      const res = await fetch("/api/audit", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Quote audit failed. Please try a clearer image.");
      router.push(data.redirectUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unexpected error analyzing quote.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-4">
        <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
          Free Quote Scope Score
        </span>
        <h2 className="mt-2 text-xl font-bold text-slate-900">Upload Your Contractor HVAC Quote (PDF or Photo)</h2>
        <p className="mt-1 text-sm text-slate-600">
          Checks 9 hidden scope traps: permits, Manual J load sizing, copper line-set reuse, labor warranties, and regional replacement ranges.
        </p>
      </div>
      <div className="space-y-4">
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center transition hover:border-slate-500">
          <span className="text-sm font-semibold text-slate-800">{file ? file.name : "Click to select contractor PDF, JPG, or PNG"}</span>
          <span className="mt-1 text-xs text-slate-500">Max 10 MB &bull; Uploaded files auto-purge immediately after scan</span>
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600">ZIP Code (for regional cost range)</label>
            <input type="text" inputMode="numeric" maxLength={10} placeholder="e.g. 85016 or 80903" value={zipCode} onChange={(e) => setZipCode(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none" />
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600">Home Sq. Ft. (optional)</label>
            <input type="number" min={300} max={15000} placeholder="e.g. 2100" value={homeSqft} onChange={(e) => setHomeSqft(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none" />
          </div>
        </div>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
        <button type="submit" disabled={loading} className="w-full rounded-xl bg-slate-900 px-5 py-3 text-sm font-bold text-white transition hover:bg-slate-800 disabled:opacity-60">
          {loading ? "Scanning line items, warranties & scope gaps (10–20s)..." : "Audit My HVAC Quote Free"}
        </button>
      </div>
    </form>
  );
}
