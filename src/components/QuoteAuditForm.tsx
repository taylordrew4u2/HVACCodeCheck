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
const input = "site-field mt-2 block w-full min-w-0 text-base font-normal";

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
    <form onSubmit={submit} className="site-card space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <h2 className="text-xl font-bold tracking-tight sm:col-span-3">Your estimate</h2>
        <label className="block min-w-0 text-sm font-semibold sm:col-span-3">
          What is the quote for?
          <select required className={input} value={job} onChange={e => setJob(e.target.value as TypedJob)}>
            <option value="" disabled>Choose one</option>
            {jobs.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="block min-w-0 text-sm font-semibold sm:col-span-2">
          Total price on the quote (optional)
          <input type="text" inputMode="decimal" autoComplete="off" maxLength={12} placeholder="e.g. 11500" className={input}
            value={total} onChange={e => setTotal(e.target.value)} />
        </label>
        <label className="block min-w-0 text-sm font-semibold">
          ZIP code (optional)
          <input type="text" inputMode="numeric" autoComplete="postal-code" maxLength={10} className={input}
            value={zip} onChange={e => setZip(e.target.value)} />
        </label>
      </div>
      <fieldset className="min-w-0">
        <legend className="text-xl font-bold tracking-tight">What’s included in writing?</legend>
        <p className="mb-4 mt-1 text-[#506573]">Check only the items you can find in the quote. Leave the rest blank.</p>
        {asked.map(field => (
          <label key={field} className="flex min-h-12 cursor-pointer items-center gap-3 border-t border-[#dce5e9] py-3 text-[15px] hover:bg-[#f4f8f9] focus-within:bg-[#f4f8f9]">
            <input type="checkbox" className="h-5 w-5 shrink-0 cursor-pointer accent-[#17546b]" checked={flags[field]}
              onChange={e => setFlags({ ...flags, [field]: e.target.checked })} />
            {CHECKLIST_ITEMS[field]}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
      <div>
        <p id={hint} className="mb-4 text-sm leading-relaxed text-[#506573]">
          Your answers are sent to this site to build the report. No name, email or file is asked for.
          Anyone with the link can open your report. Keep it private.
        </p>
        <button type="submit" disabled={sending} aria-describedby={hint}
          className="site-button w-full disabled:opacity-60 sm:w-auto">
          {sending ? "Building your report…" : "Build my report"}
        </button>
      </div>
    </form>
  );
}
