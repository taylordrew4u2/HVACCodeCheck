"use client";

import { useState } from "react";

export function ReportActions({ allowBookmark }: { allowBookmark: boolean }) {
  const [copyStatus, setCopyStatus] = useState("");
  async function copyReportLink() {
    try {
      await navigator.clipboard.writeText(window.location.origin + window.location.pathname);
      setCopyStatus("Private report link copied.");
    } catch {
      setCopyStatus("Copy the report address from your browser’s address bar.");
    }
  }
  return (
    <div className="flex flex-wrap items-start gap-4 text-sm print:hidden">
      <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white" onClick={() => window.print()}>
        Print / Save PDF
      </button>
      {allowBookmark && (
        <details className="max-w-md py-2">
          <summary className="cursor-pointer font-semibold underline">Bookmark this private report</summary>
          <p className="mt-2">Press ⌘D on Mac or Ctrl+D on Windows. On a phone, choose Add Bookmark from the browser’s menu or share sheet. Anyone with the saved link can open your report.</p>
          <button type="button" onClick={copyReportLink} className="mt-2 underline">Copy private report link</button>
          <p role="status">{copyStatus}</p>
        </details>
      )}
    </div>
  );
}
