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
