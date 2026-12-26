import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://hvaccodecheck.com"),
  title: {
    default: "HVACCodeCheck — Furnace, AC & Mini-Split Error Code Lookup + Quote Checklist",
    template: "%s | HVACCodeCheck",
  },
  description:
    "Look up 240 HVAC codes and indicator patterns across 10 brands. Compare written quotes with planning examples for all 50 states and DC.",
  alternates: { canonical: "/" },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    siteName: "HVACCodeCheck",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/og-card.png",
        width: 1200,
        height: 630,
        alt: "HVACCodeCheck — Furnace, AC & Mini-Split Error Code Lookup + Quote Checklist",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og-card.png"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const typedReportsEnabled = process.env.ENABLE_TYPED_REPORTS === "true";

  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
            <Link href="/" className="text-lg font-extrabold tracking-tight text-slate-900">
              HVAC<span className="text-amber-600">CodeCheck</span>
            </Link>
            <nav className="flex flex-wrap items-center gap-4 text-sm font-medium text-slate-700 sm:gap-5">
              <Link href="/codes" className="hover:text-slate-950">Error Codes</Link>
              <Link href="/costs" className="hover:text-slate-950">Regional Costs</Link>
              {typedReportsEnabled && (
                <Link href="/quote-check/audit" className="hover:text-slate-950">Scope Report</Link>
              )}
              <Link href="/quote-check" className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-white hover:bg-slate-800">
                Quote Checklist
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
        <footer className="mt-16 border-t border-slate-200 bg-white py-8 text-xs text-slate-500">
          <div className="mx-auto max-w-5xl space-y-3 px-4">
            <div className="flex flex-wrap items-center gap-4 font-semibold text-slate-700">
              <Link href="/codes" className="hover:underline">Error Code Directory</Link>
              <Link href="/costs" className="hover:underline">Regional Cost Benchmarks</Link>
              {typedReportsEnabled && (
                <Link href="/quote-check/audit" className="hover:underline">Quote Scope Report</Link>
              )}
              <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
              <Link href="/terms" className="hover:underline">Terms &amp; Safety Disclaimer</Link>
              <a href="/sitemap.xml" className="hover:underline">XML Sitemap</a>
            </div>
            <p>
              <strong>Safety notice.</strong> HVACCodeCheck is independent of equipment manufacturers. Leave panels closed and repairs to a licensed technician. If you suspect a gas leak or a carbon monoxide alarm sounds, leave immediately. Avoid switches and call 911 from a safe location outside.
            </p>
            <p>&copy; {new Date().getFullYear()} HVACCodeCheck.com. All rights reserved.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
