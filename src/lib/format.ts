// Display helpers shared by the catalog pages.

export function equipmentLabel(type: string): string {
  if (type === "ac") return "AC";
  if (type === "mini_split") return "mini-split";
  return type.replace(/_/g, " ");
}

export function zipPrefixLabel(prefixes: string[]): string {
  return prefixes.map((prefix) => `${prefix}xx`).join(", ");
}

// Body of a <script type="application/ld+json"> tag. Escaping "<" keeps catalog text from closing the tag.
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
