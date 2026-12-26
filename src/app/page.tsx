import type { Metadata } from "next";
import Link from "next/link";
import { HomeLookup } from "@/components/HomeLookup";
import "./home.css";
import { BRAND_CATALOG, serviceShortLabel } from "@/lib/format";
import { listAllCityBenchmarks, listAllFaultCodes } from "@/lib/supabase";
import type { CityCostBenchmark } from "@/lib/types";

function selectFeaturedMetros(cities: CityCostBenchmark[], limit = 24): CityCostBenchmark[] {
  const preferredSlugs = [
    "los-angeles",
    "miami",
    "irvine",
    "tampa",
    "san-diego",
    "orlando",
    "san-francisco",
    "fort-lauderdale",
    "oakland",
    "west-palm-beach",
    "san-jose",
    "jacksonville",
    "sacramento",
    "naples",
    "palm-springs",
    "sarasota",
    "riverside",
    "fort-myers",
    "new-york-city",
    "dallas",
    "houston",
    "chicago",
    "phoenix",
    "atlanta",
  ];
  const picked: CityCostBenchmark[] = [];
  const seenCities = new Set<string>();

  for (const slug of preferredSlugs) {
    const match = cities.find((c) => c.city_slug === slug && !seenCities.has(`${c.state_slug}/${c.city_slug}`));
    if (match) {
      picked.push(match);
      seenCities.add(`${match.state_slug}/${match.city_slug}`);
    }
    if (picked.length >= limit) return picked;
  }

  for (const c of cities) {
    const key = `${c.state_slug}/${c.city_slug}`;
    if (!seenCities.has(key)) {
      picked.push(c);
      seenCities.add(key);
    }
    if (picked.length >= limit) break;
  }
  return picked;
}

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default async function HomePage() {
  const [codes, cities] = await Promise.all([listAllFaultCodes(), listAllCityBenchmarks()]);
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";
  const featuredCities = selectFeaturedMetros(cities, 24);

  return (
    <div className="home">
      <HomeLookup codes={codes.map(({ brand, code_slug, code_display, board_family, equipment_type, severity }) => ({
        brand, code_slug, code_display, board_family, equipment_type, severity,
      }))} />

      <section className="home-wrap replacement-tools" aria-label="Replacement tools">
        <details id="quote" className="tool-card">
          <summary>
            <span className="tool-icon">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="4" y="4" width="16" height="18" rx="2" />
                <rect x="8" y="2" width="8" height="4" rx="1" fill="#e9f1f5" />
                <path d="m8 14 3 3 5-6" />
              </svg>
            </span>
            <span>
              <strong>Check a replacement quote</strong>
              <small>See what’s included or compare two estimates side by side.</small>
            </span>
            <svg className="tool-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 9 7 7 7-7" /></svg>
          </summary>
          <div className="quote-links">
            <Link href="/quote-check">
              <span>
                <strong>Free checklist and comparison sheet</strong>
                <small>Check one quote or print a worksheet for two.</small>
              </span>
              <span aria-hidden="true">→</span>
            </Link>
            {typedReportsEnabled && (
              <Link href="/quote-check/audit" prefetch={false}>
                <span>
                  <strong>Get a private quote report</strong>
                  <small>Enter details online.{process.env.ENABLE_STRIPE_PAYMENTS === "true" && " The full report is a paid option."}</small>
                </span>
                <span aria-hidden="true">→</span>
              </Link>
            )}
          </div>
        </details>
        <Link href="/costs" className="tool-card cost-link" id="costs">
          <span className="tool-icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
              <circle cx="12" cy="10" r="2.8" />
            </svg>
          </span>
          <span>
            <strong>Explore replacement costs</strong>
            <small>Find example prices by city and type of system.</small>
          </span>
          <span aria-hidden="true">→</span>
        </Link>
      </section>

      {/* Keep the existing crawlable brand, code and city links available without a wall of cards. */}
      <details id="brands" className="home-wrap home-directory">
        <summary>Browse by brand or city</summary>
        <h2><Link href="/codes">All {codes.length} error code guides</Link></h2>
        <ul>
          {BRAND_CATALOG.map(b => (
            <li key={b.slug}>
              <Link href={`/codes/${b.slug}`}>{b.name}</Link>
              {codes.filter(c => c.brand === b.slug).slice(0, 2).map(c => (
                <Link key={c.code_slug} href={`/codes/${b.slug}/${c.code_slug}`} prefetch={false}>
                  <span className="sr-only">{b.shortName} </span>{c.code_display}
                </Link>
              ))}
            </li>
          ))}
        </ul>
        <h2><Link href="/costs">All {cities.length} replacement cost examples</Link></h2>
        <ul>
          {featuredCities.map(city => (
            <li key={city.id}>
              <Link href={`/costs/${city.service_type}/${city.state_slug}/${city.city_slug}`} prefetch={false}>
                {city.city_display}, {city.state_display} — {serviceShortLabel(city.service_type)}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
