import { createHash, timingSafeEqual } from "node:crypto";

// Constant-time check of a caller-supplied shared secret. Hashing both sides first gives
// equal-length buffers, so neither the length nor the first differing byte shows in timing.
export function sameSecret(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}
