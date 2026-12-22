// Optional quote-form fields arrive as free text (or a File). Keep only what the
// quote_audits columns and the model prompt can take; anything else becomes null.

export function parseZip(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^\s*(\d{5})(?:-\d{4})?\s*$/.exec(value)?.[1] ?? null;
}

export function parseHomeSqft(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const sqft = Math.round(Number(text));
  return sqft >= 100 && sqft <= 50000 ? sqft : null;
}

// A typed quote total: digits with an optional $ and thousands commas, kept as whole dollars.
export function parseQuoteTotal(value: unknown): number | null {
  const text = typeof value === "number" ? String(value)
    : typeof value === "string" ? value.trim().replace(/^\$\s*/, "").replace(/,/g, "") : "";
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const dollars = Math.round(Number(text));
  return dollars >= 500 && dollars <= 250000 ? dollars : null;
}
