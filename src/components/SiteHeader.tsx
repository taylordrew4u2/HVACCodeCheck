"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";

function SiteNavigation({ path, typedReportsEnabled }: { path: string; typedReportsEnabled: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const home = path === "/";
  function current(href: string) {
    if (path === href) return "page";
    if (href !== "/quote-check" && path.startsWith(href + "/")) return "location";
  }

  return (
    <div className={home ? "home-navigation" : "site-navigation"} onKeyDown={event => {
      if (expanded && event.key === "Escape") {
        setExpanded(false);
        toggle.current?.focus();
      }
    }}>
      {!home && (
        <button type="button" className="site-menu" ref={toggle} aria-expanded={expanded}
          aria-controls="primary-links" onClick={() => setExpanded(!expanded)}>
          <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true">
            <path d={expanded ? "M4 4l12 12M4 16L16 4" : "M2 4h16M2 10h16M2 16h16"}
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          {expanded ? "Close" : "Menu"}
        </button>
      )}
      <nav id="primary-links" aria-label="Main" onClick={() => setExpanded(false)}>
        <Link href="/codes" aria-current={current("/codes")}>Browse codes</Link>
        {home ? (
          <a href="#quote" onClick={() => {
            const details = document.getElementById("quote");
            if (details instanceof HTMLDetailsElement) details.open = true;
          }}>Check a quote</a>
        ) : (
          <Link href="/quote-check" aria-current={current("/quote-check")}>Check a quote</Link>
        )}
        <Link href="/costs" aria-current={current("/costs")}>Cost examples</Link>
        {!home && typedReportsEnabled && (
          <Link href="/quote-check/audit" prefetch={false} aria-current={current("/quote-check/audit")}>Scope Report</Link>
        )}
      </nav>
    </div>
  );
}

export function SiteHeader({ typedReportsEnabled }: { typedReportsEnabled: boolean }) {
  const path = usePathname();
  return (
    <header className="home-header">
      <div className="home-wrap">
        <Link href="/" className="home-brand" aria-label="HVACCodeCheck home">
          <svg viewBox="0 0 28 28" aria-hidden="true">
            <path d="M2 14h5l3-9 5 18 3-9h8" fill="none" stroke="#ffb331" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          HVAC<b>CodeCheck</b>
        </Link>
        <SiteNavigation key={path} path={path} typedReportsEnabled={typedReportsEnabled} />
      </div>
    </header>
  );
}
