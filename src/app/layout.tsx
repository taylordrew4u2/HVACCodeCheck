import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";
import "./site.css";
import "./home.css";
import "./quote-flow.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://hvaccodecheck.com"),
  title: {
    default: "HVACCodeCheck — Furnace, AC & Mini-Split Error Code Lookup + Quote Checklist",
    template: "%s | HVACCodeCheck",
  },
  description:
    "Look up 240 HVAC codes and indicator patterns across 10 brands. Compare written quotes with planning examples for all 50 states and DC.",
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
        <a href="#main" className="skip-link">Skip to content</a>
        <SiteHeader typedReportsEnabled={typedReportsEnabled} />
        <main id="main" className="w-full flex-1">{children}</main>
        <footer className="site-footer">
          <div className="space-y-3">
            <nav aria-label="Footer">
              <Link href="/codes">Error Code Directory</Link>
              <Link href="/quote-check">Quote Checklist</Link>
              <Link href="/costs">Regional Cost Examples</Link>
              {typedReportsEnabled && (
                <Link href="/quote-check/audit" prefetch={false}>Quote Scope Report</Link>
              )}
              <Link href="/privacy">Privacy Policy</Link>
              <Link href="/terms">Terms &amp; Safety Disclaimer</Link>
              <a href="/sitemap.xml">XML Sitemap</a>
            </nav>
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
