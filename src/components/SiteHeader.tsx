"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function SiteHeader({ typedReportsEnabled }: { typedReportsEnabled: boolean }) {
  if (usePathname() === "/") {
    return (
      <header className="home-header">
        <div className="home-wrap">
          <Link href="/" className="home-brand">
            <svg viewBox="0 0 28 28" aria-hidden="true">
              <path d="M2 14h5l3-9 5 18 3-9h8" fill="none" stroke="#ffb331" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            HVAC<b>CodeCheck</b>
          </Link>
          <nav>
            <Link href="/codes">Browse codes</Link>
            <a href="#quote" onClick={() => {
              const details = document.getElementById("quote");
              if (details instanceof HTMLDetailsElement) details.open = true;
            }}>Check a quote</a>
            <Link href="/costs">Cost examples</Link>
          </nav>
        </div>
      </header>
    );
  }

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
        <Link href="/" className="text-lg font-extrabold tracking-tight text-slate-900">
          HVAC<span className="text-amber-600">CodeCheck</span>
        </Link>
        <nav className="flex flex-wrap items-center gap-4 text-sm font-medium text-slate-700 sm:gap-5">
          <Link href="/codes" className="hover:text-slate-950">Error Codes</Link>
          <Link href="/costs" className="hover:text-slate-950">Regional Costs</Link>
          {typedReportsEnabled && (
            <Link href="/quote-check/audit" className="hover:text-slate-950">Scope Report</Link>
          )}
          <Link href="/quote-check" className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-white hover:bg-slate-800">
            Quote Checklist
          </Link>
        </nav>
      </div>
    </header>
  );
}
