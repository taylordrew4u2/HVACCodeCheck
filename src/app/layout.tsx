import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://hvaccodecheck.com"),
  title: {
    default: "HVACCodeCheck — Furnace & AC Error Code Lookup + Quote Checklist",
    template: "%s | HVACCodeCheck",
  },
  description:
    "Decode Carrier, Trane, Goodman, Lennox, Rheem, and York HVAC control board error codes and audit contractor replacement quotes for hidden scope and warranty gaps.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
            <Link href="/" className="text-lg font-extrabold tracking-tight text-slate-900">
              HVAC<span className="text-amber-600">CodeCheck</span>
            </Link>
            <nav className="flex items-center gap-5 text-sm font-medium text-slate-700">
              <Link href="/#brands" className="hover:text-slate-950">Error Codes</Link>
              <Link href="/#costs" className="hover:text-slate-950">Regional Costs</Link>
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
              <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
              <Link href="/terms" className="hover:underline">Terms &amp; Safety Disclaimer</Link>
              <Link href="/disclosure" className="hover:underline">Affiliate &amp; Call Disclosure</Link>
              <Link href="/sitemap.xml" className="hover:underline">XML Sitemap</Link>
            </div>
            <p>
              <strong>Safety &amp; Independence Notice:</strong> HVACCodeCheck.com is an independent homeowner reference and scope-comparison utility—not affiliated with Carrier, Trane, Goodman, Lennox, Rheem, or York, and not a substitute for a licensed HVAC/R or electrical contractor. Always disconnect power and shut off gas before opening equipment panels.
            </p>
            <p>&copy; {new Date().getFullYear()} HVACCodeCheck.com. All rights reserved.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
