import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PAGES = ["/login", "/forgot-password", "/reset-password", "/verify-email"];
// /api/v1/branding: name, footer and logo are public (sign-in page, emails); changing them still needs a Super Admin.
const PUBLIC_API = ["/api/v1/auth/", "/api/cron/", "/api/health", "/api/v1/branding"];

/** Largest accepted request body (a 100 MB video plus form overhead). next.config.ts allows the middleware this much. */
const MAX_REQUEST_BYTES = 105 * 1024 * 1024;

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has("mh_session");

  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_REQUEST_BYTES) return NextResponse.json({ error: "The upload is too large (100 MB at most)" }, { status: 413 });

  // CSRF: state-changing API calls must come from our own origin.
  if (pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !pathname.startsWith("/api/cron/")) {
    // Browsers always send Origin on cross-site POST/PATCH/DELETE; a missing Origin means a non-browser client,
    // which can't ride the user's cookie (SameSite=Lax). "null" or malformed origins are rejected.
    const origin = req.headers.get("origin");
    if (origin !== null) {
      let host: string | null = null;
      try {
        host = new URL(origin).host;
      } catch {
        host = null;
      }
      if (!host || host !== req.headers.get("host")) {
        return NextResponse.json({ error: "Cross-origin request blocked" }, { status: 403 });
      }
    }
  }

  if (pathname.startsWith("/api/")) {
    if (!hasSession && !PUBLIC_API.some((p) => pathname.startsWith(p))) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    return NextResponse.next();
  }

  const isPublic = PUBLIC_PAGES.some((p) => pathname.startsWith(p));
  if (!hasSession && !isPublic) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
