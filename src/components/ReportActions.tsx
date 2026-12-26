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
    <div className="flex flex-wrap items-start gap-x-5 gap-y-2 text-sm print:hidden">
      <button type="button" className="site-button-secondary" onClick={() => window.print()}>
        Print / Save PDF
      </button>
      {allowBookmark && (
        <details className="max-w-md py-3">
          <summary className="site-link cursor-pointer">Bookmark this private report</summary>
          <p className="mt-2">Press ⌘D on Mac or Ctrl+D on Windows. On a phone, choose Add Bookmark from the browser’s menu or share sheet. Anyone with the saved link can open your report.</p>
          <button type="button" onClick={copyReportLink} className="site-link mt-3">Copy private report link</button>
          <p role="status">{copyStatus}</p>
        </details>
      )}
    </div>
  );
}
