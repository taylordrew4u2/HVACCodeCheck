"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { askedItems, CHECKLIST_ITEMS, JOB_TYPES } from "@/lib/checklist";
import type { ScopeFlags, TypedJob } from "@/lib/types";

// The report wording stays on the server.
const fields = Object.keys(CHECKLIST_ITEMS) as (keyof ScopeFlags)[];
const jobs = Object.entries(JOB_TYPES) as [TypedJob, string][];
export const emptyFlags = Object.fromEntries(fields.map(field => [field, false])) as Record<keyof ScopeFlags, boolean>;
const failed = "Could not build your report. Please try again.";
const input = "site-field mt-1 block w-full min-w-0 text-base font-normal";

export type QuoteAnswers = {
  job: TypedJob;
  flags: ScopeFlags;
  zip: string | null;
  totalUsd: number | null;
};

type Review = {
  flags: ScopeFlags;
  job: TypedJob | "";
  setJob: (job: TypedJob | "") => void;
  setBusy: (busy: boolean) => void;
  cancel: () => void;
};

export function QuoteItems({ asked, flags, onChange }: {
  asked: (keyof ScopeFlags)[];
  flags: ScopeFlags;
  onChange: (flags: ScopeFlags) => void;
}) {
  return asked.map(field => (
    <label key={field} className="quote-item">
      <input type="checkbox" checked={flags[field]}
        onChange={e => onChange({ ...flags, [field]: e.target.checked })} />
      {CHECKLIST_ITEMS[field]}
    </label>
  ));
}

// An inline review reads the checklist directly. A fresh standalone form is
// blank. Only a visitor editing their own saved summary starts with answers.
export function QuoteAuditForm({ review, initial, onBusy }: {
  review?: Review;
  initial?: QuoteAnswers;
  onBusy?: (busy: boolean) => void;
}) {
  const router = useRouter();
  const hint = useId();
  const busy = useRef(false);
  const context = useRef<HTMLDetailsElement>(null);
  const [formJob, setFormJob] = useState<TypedJob | "">(initial?.job ?? "");
  const [total, setTotal] = useState(initial?.totalUsd?.toString() ?? "");
  const [zip, setZip] = useState(initial?.zip ?? "");
  const [formFlags, setFormFlags] = useState(() => {
    if (!initial) return emptyFlags;
    // Saved rows mark skipped items as covered for scoring. They are not
    // answers the customer gave and must never be prechecked after a job change.
    const flags = { ...emptyFlags };
    for (const field of askedItems(initial.job)) flags[field] = initial.flags[field] === true;
    return flags;
  });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = review ? review.job : formJob;
  const flags = review ? review.flags : formFlags;
  const asked = job ? askedItems(job) : fields;

  function markBusy(value: boolean) {
    busy.current = value;
    setSending(value);
    review?.setBusy(value);
    onBusy?.(value);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    if (!job) return setError("Choose what the quote is for.");
    markBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/quote-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        referrerPolicy: "no-referrer",
        body: JSON.stringify({
          jobType: job, totalUsd: total.trim(), zipCode: zip.trim(),
          flags: Object.fromEntries(asked.map(key => [key, flags[key]])),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || typeof data?.redirectUrl !== "string" || !/^\/quote-check\/report\/[a-f0-9]{48}$/.test(data.redirectUrl)) {
        throw new Error(res.status === 400 && typeof data?.error === "string" ? data.error : failed);
      }
      router.push(data.redirectUrl);
    } catch (e) {
      if (context.current && (total || zip)) context.current.open = true;
      setError(e instanceof Error && !(e instanceof TypeError) ? e.message : failed);
      markBusy(false);
    }
  }

  const comparisonFields = (
    <div className={review ? "grid gap-3" : "grid gap-4 sm:grid-cols-2"}>
      <label className="block min-w-0 text-sm font-semibold">
        Total price on the quote (optional)
        <input type="text" inputMode="decimal" autoComplete="off" maxLength={12} placeholder="e.g. 11500" className={input}
          value={total} onChange={e => setTotal(e.target.value)} />
      </label>
      <label className="block min-w-0 text-sm font-semibold">
        ZIP code (optional)
        <input type="text" inputMode="numeric" autoComplete="off" maxLength={10} className={input}
          value={zip} onChange={e => setZip(e.target.value)} />
      </label>
    </div>
  );

  return (
    <form onSubmit={submit} className={review ? "quote-review" : "site-card"}>
      <fieldset disabled={sending} className="min-w-0 space-y-4">
        <legend className="text-xl font-bold tracking-tight">
          {review ? "Review your answers" : initial ? "Update your estimate" : "Your estimate"}
        </legend>
        {review && <p className="text-sm text-[#506573]">Your selections are here. You can still edit the checklist.</p>}
        <label className="block text-sm font-semibold">
          What is the quote for?
          <select required className={input} value={job} onChange={e => {
            const selected = e.target.value as TypedJob;
            if (review) review.setJob(selected);
            else setFormJob(selected);
          }}>
            <option value="" disabled>Choose one</option>
            {jobs.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {job === "furnace-replacement" && (
          <p role="status" className="rounded-lg bg-[#eff5f7] p-3 text-sm text-[#34586c]">
            A furnace-only report uses eight items. The refrigerant line question is skipped.
          </p>
        )}
        {review ? (
          <details ref={context}>
            <summary className="cursor-pointer py-1 text-sm font-semibold text-[#225571]">
              {zip || total ? "Price comparison details included" : "Add a price and ZIP code (optional)"}
            </summary>
            <p className="mb-3 mt-1 text-sm text-[#506573]">We can show a planning range if your ZIP prefix and job match a published example.</p>
            {comparisonFields}
          </details>
        ) : comparisonFields}
        {!review && (
          <fieldset className="min-w-0">
            <legend className="text-xl font-bold tracking-tight">What’s included in writing?</legend>
            <p className="mb-4 mt-1 text-[#506573]">Check only the items you can find in the quote. Leave the rest blank.</p>
            <QuoteItems asked={asked} flags={flags} onChange={setFormFlags} />
          </fieldset>
        )}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
        <p id={hint} className="text-sm leading-relaxed text-[#506573]">
          Your answers are sent to this site when you create your free summary. Anyone with the link can open it. Keep it private.
          {initial && " This creates a new report. Your original report and any purchase stay with the original link."}
        </p>
        <button type="submit" aria-describedby={hint} className="site-button w-full disabled:opacity-60">
          {sending ? "Building your summary…" : initial ? "Create a new free summary" : "See my free summary"}
        </button>
        {review && (
          <button type="button" className="site-link w-full py-2 text-sm" onClick={review.cancel}>Keep using the checklist</button>
        )}
      </fieldset>
    </form>
  );
}
