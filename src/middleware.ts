import { NextRequest, NextResponse } from "next/server";

export function middleware(req: NextRequest) {
  const host = req.headers.get("host") || "";
  if (/^www\.hvaccodecheck\.com(:\d+)?$/i.test(host)) {
    const url = req.nextUrl.clone();
    url.host = "hvaccodecheck.com";
    url.protocol = "https:";
    url.port = "";
    return NextResponse.redirect(url, 308);
  }
  const response = NextResponse.next();
  // No page here is meant to be embedded by another site or have its content type guessed.
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  if (req.nextUrl.pathname.startsWith("/quote-check/report/") || req.nextUrl.pathname === "/quote-check/return") {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-touch-icon\\.png|og-card\\.png|robots\\.txt).*)"],
};
