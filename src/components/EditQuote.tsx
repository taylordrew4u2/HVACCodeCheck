"use client";

import { useId, useRef, useState } from "react";
import { QuoteAuditForm, type QuoteAnswers } from "@/components/QuoteAuditForm";

export function EditQuote({ quote }: { quote: QuoteAnswers }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className="site-link py-2 text-sm print:hidden" aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}>Edit answers</button>
      <dialog ref={dialog} aria-labelledby={title} className="quote-editor"
        onCancel={event => { if (busy) event.preventDefault(); }}
        onClose={() => setOpen(false)}>
        <div className="flex items-center justify-between gap-3 px-5 py-3">
          <h2 id={title}>Edit answers</h2>
          <button type="button" disabled={busy} className="site-link p-2 text-sm" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
        {open && <QuoteAuditForm initial={quote} onBusy={setBusy} />}
      </dialog>
    </>
  );
}
