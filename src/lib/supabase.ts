import { createClient, SupabaseClient } from "@supabase/supabase-js";
import seedData from "./seed-fallback.json";
import { CityCostBenchmark, FaultCode } from "./types";

export function getSupabasePublic(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  try {
    return createClient(url, anon, { auth: { persistSession: false } });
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

export async function listAllFaultCodes(): Promise<FaultCode[]> {
  const sb = getSupabasePublic();
  if (sb) {
    const { data, error } = await sb
      .from("fault_codes")
      .select("*")
      .order("brand", { ascending: true })
      .order("code_display", { ascending: true });
    if (!error && data && data.length > 0) return data as FaultCode[];
  }
  return seedData.fault_codes as unknown as FaultCode[];
}

export async function listFaultCodesByBrand(brand: string): Promise<FaultCode[]> {
  const normalized = brand.toLowerCase();
  const sb = getSupabasePublic();
  if (sb) {
    const { data, error } = await sb
      .from("fault_codes")
      .select("*")
      .eq("brand", normalized)
      .order("code_display", { ascending: true });
    if (!error && data && data.length > 0) return data as FaultCode[];
  }
  return (seedData.fault_codes as unknown as FaultCode[]).filter(
    (c) => c.brand === normalized
  );
}

export async function getFaultCode(brand: string, codeSlug: string): Promise<FaultCode | null> {
  const b = brand.toLowerCase();
  const s = codeSlug.toLowerCase();
  const sb = getSupabasePublic();
  if (sb) {
    const { data, error } = await sb
      .from("fault_codes")
      .select("*")
      .eq("brand", b)
      .eq("code_slug", s)
      .limit(1)
      .maybeSingle();
    if (!error && data) return data as FaultCode;
  }
  return (
    (seedData.fault_codes as unknown as FaultCode[]).find(
      (c) => c.brand === b && c.code_slug === s
    ) ?? null
  );
}

export async function listAllCityBenchmarks(): Promise<CityCostBenchmark[]> {
  const sb = getSupabasePublic();
  if (sb) {
    const { data, error } = await sb
      .from("city_cost_benchmarks")
      .select("*")
      .order("state_slug", { ascending: true })
      .order("city_slug", { ascending: true });
    if (!error && data && data.length > 0) return data as CityCostBenchmark[];
  }
  return seedData.city_cost_benchmarks as unknown as CityCostBenchmark[];
}

export async function getCityBenchmark(
  serviceType: string,
  stateSlug: string,
  citySlug: string
): Promise<CityCostBenchmark | null> {
  const sb = getSupabasePublic();
  if (sb) {
    const { data, error } = await sb
      .from("city_cost_benchmarks")
      .select("*")
      .eq("service_type", serviceType)
      .eq("state_slug", stateSlug)
      .eq("city_slug", citySlug)
      .maybeSingle();
    if (!error && data) return data as CityCostBenchmark;
  }
  return (
    (seedData.city_cost_benchmarks as unknown as CityCostBenchmark[]).find(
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
