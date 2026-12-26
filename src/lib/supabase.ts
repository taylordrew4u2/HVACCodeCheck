import { createClient, SupabaseClient } from "@supabase/supabase-js";
import seedData from "./seed-fallback.json";
import { CityCostBenchmark, FaultCode } from "./types";

const PUBLIC_FETCH_TIMEOUT_MS = 4_000;
const CATALOG_CACHE_TTL_MS = 15_000;

function publicCacheKey(): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}|${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""}`;
}

const boundedPublicFetch: typeof fetch = async (input, init) => {
  const timeout = AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
};

export function getSupabasePublic(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  try {
    return createClient(url, anon, {
      auth: { persistSession: false },
      global: { fetch: boundedPublicFetch },
    });
  } catch {
    // createClient throws on a malformed URL. Readers then use the bundled catalog; /api/health reports dbConnected false.
    return null;
  }
}

export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}

// Workers can reuse an isolate across independent requests. Cache only settled
// public data, never a pending fetch, its Promise or the requesting client.
function catalogReader<T>(
  fallback: T[], route: (row: T) => string,
  query: (client: SupabaseClient) => PromiseLike<{ data: T[] | null; error: unknown }>,
): () => Promise<T[]> {
  const expected = new Set(fallback.map(route));
  let cache: { key: string; expiresAt: number; rows: T[] } | undefined;
  return async () => {
    // A seed release prerenders from the exact snapshot that will be published after build validation.
    if (process.env.SEED_CATALOG === "true") return fallback;
    const key = publicCacheKey();
    if (cache?.key === key && cache.expiresAt > Date.now()) return cache.rows;
    const client = getSupabasePublic();
    if (!client) return fallback;
    try {
      const { data, error } = await query(client);
      if (!error && data && data.length === expected.size) {
        const actual = new Set(data.map(route));
        if (actual.size === expected.size && data.every(row => expected.has(route(row)))) {
          cache = { key, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS, rows: data };
          return data;
        }
      }
    } catch {
      // Offline builds and transient network errors use the bundled catalog.
    }
    // Keep a partial response out of the build and bound retries during an
    // outage. A concurrent successful read takes precedence over fallback.
    if (cache?.key === key && cache.expiresAt > Date.now()) return cache.rows;
    cache = { key, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS, rows: fallback };
    return fallback;
  };
}

export const listAllFaultCodes = catalogReader<FaultCode>(
  seedData.fault_codes as unknown as FaultCode[],
  row => [row.brand, row.code_slug].join("/"),
  client => client.from("fault_codes").select("*").order("brand").order("code_display"),
);

export async function listFaultCodesByBrand(brand: string): Promise<FaultCode[]> {
  const normalized = brand.toLowerCase();
  const all = await listAllFaultCodes();
  return all.filter((c) => c.brand === normalized);
}

export async function getFaultCode(brand: string, codeSlug: string): Promise<FaultCode | null> {
  const b = brand.toLowerCase();
  const s = codeSlug.toLowerCase();
  const all = await listAllFaultCodes();
  return all.find((c) => c.brand === b && c.code_slug === s) ?? null;
}

export const listAllCityBenchmarks = catalogReader<CityCostBenchmark>(
  seedData.city_cost_benchmarks as unknown as CityCostBenchmark[],
  row => [row.service_type, row.state_slug, row.city_slug].join("/"),
  client => client.from("city_cost_benchmarks").select("*").order("state_slug").order("city_slug"),
);

export async function getCityBenchmark(
  serviceType: string,
  stateSlug: string,
  citySlug: string
): Promise<CityCostBenchmark | null> {
  const all = await listAllCityBenchmarks();
  return (
    all.find(
      (c) =>
        c.service_type === serviceType &&
        c.state_slug === stateSlug &&
        c.city_slug === citySlug
    ) ?? null
  );
}

export async function matchBenchmarkByZip(zipCode?: string | null): Promise<CityCostBenchmark | null> {
  if (!zipCode || zipCode.trim().length < 3) return null;
  const prefix = zipCode.trim().slice(0, 3);
  const all = await listAllCityBenchmarks();
  return all.find((row) => row.zip_prefixes.includes(prefix)) ?? null;
}
