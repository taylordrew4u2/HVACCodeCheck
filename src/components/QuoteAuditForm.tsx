"use client";
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { askedItems, CHECKLIST_ITEMS, JOB_TYPES } from "@/lib/checklist";
import type { ScopeFlags, TypedJob } from "@/lib/types";

// Import only the shared labels here. The report wording stays on the server.
const fields = Object.keys(CHECKLIST_ITEMS) as (keyof ScopeFlags)[];
const jobs = Object.entries(JOB_TYPES) as [TypedJob, string][];
const empty = Object.fromEntries(fields.map(field => [field, false])) as Record<keyof ScopeFlags, boolean>;
const failed = "Could not build your report. Please try again.";
const input = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base font-normal text-slate-900";

// Nothing is chosen, typed or ticked for the visitor: the report must reflect only what they entered.
export function QuoteAuditForm() {
  const router = useRouter();
  const hint = useId();
  const [job, setJob] = useState<TypedJob | "">("");
  const [total, setTotal] = useState("");
  const [zip, setZip] = useState("");
  const [flags, setFlags] = useState(empty);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = job ? askedItems(job) : fields;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!job) return setError("Choose what the quote is for.");
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/quote-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobType: job, totalUsd: total.trim(), zipCode: zip.trim(), flags }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.redirectUrl !== "string") throw new Error(typeof data.error === "string" ? data.error : failed);
      router.push(data.redirectUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : failed);
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block text-sm font-semibold text-slate-900 sm:col-span-3">
          What is the quote for?
          <select required className={input} value={job} onChange={e => setJob(e.target.value as TypedJob)}>
            <option value="" disabled>Choose one</option>
            {jobs.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-slate-900 sm:col-span-2">
          Total price on the quote (optional)
          <input type="text" inputMode="decimal" autoComplete="off" maxLength={12} placeholder="e.g. 11500" className={input}
            value={total} onChange={e => setTotal(e.target.value)} />
        </label>
        <label className="block text-sm font-semibold text-slate-900">
          ZIP code (optional)
          <input type="text" inputMode="numeric" autoComplete="postal-code" maxLength={10} className={input}
            value={zip} onChange={e => setZip(e.target.value)} />
        </label>
      </div>
      <fieldset>
        <legend className="text-xl font-bold text-slate-950">Which of these can you find in writing on the quote?</legend>
        <p className="my-3 text-sm text-slate-600">Tick only what is written down. Leave the rest blank.</p>
        {asked.map(field => (
          <label key={field} className="flex cursor-pointer items-center gap-3 border-t py-3 text-sm">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-700" checked={flags[field]}
              onChange={e => setFlags({ ...flags, [field]: e.target.checked })} />
            {CHECKLIST_ITEMS[field]}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
      <div>
        <button type="submit" disabled={sending} aria-describedby={hint}
          className="w-full rounded-lg bg-slate-900 px-5 py-3 text-base font-semibold text-white hover:bg-slate-800 focus-visible:outline-offset-2 disabled:opacity-60 sm:w-auto">
          {sending ? "Building your report…" : "Build my report"}
        </button>
        <p id={hint} className="mt-2 text-sm text-slate-600">
          Your answers are sent to this site to build the report. No name, email or file is asked for.
        </p>
      </div>
    </form>
  );
}
