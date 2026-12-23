import type { MetadataRoute } from "next";
import { listAllCityBenchmarks, listAllFaultCodes } from "@/lib/supabase";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://hvaccodecheck.com";
  const [codes, cities] = await Promise.all([listAllFaultCodes(), listAllCityBenchmarks()]);
  const brands = Array.from(new Set(codes.map((c) => c.brand)));

  return [
    { url: base, changeFrequency: "weekly", priority: 1.0 },
    { url: `${base}/codes`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/costs`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/quote-check`, changeFrequency: "weekly", priority: 0.9 },
    ...brands.map((b) => ({ url: `${base}/codes/${b}`, changeFrequency: "weekly" as const, priority: 0.85 })),
    ...codes.map((c) => ({ url: `${base}/codes/${c.brand}/${c.code_slug}`, changeFrequency: "monthly" as const, priority: 0.8 })),
    ...cities.map((city) => ({ url: `${base}/costs/${city.service_type}/${city.state_slug}/${city.city_slug}`, changeFrequency: "monthly" as const, priority: 0.8 })),
  ];
}
