import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { completeAuth, OAUTH_COOKIE } from "@/lib/google/oauth";

/** Google redirects here after consent. Always lands the admin back on the Google settings page with a status message. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const base = (process.env.APP_URL ?? req.nextUrl.origin).replace(/\/$/, "");
  const back = (params: Record<string, string>) => {
    const res = NextResponse.redirect(`${base}/settings/integrations/google?${new URLSearchParams(params)}`);
    res.cookies.set(OAUTH_COOKIE, "", { path: "/api/v1/oauth/google", maxAge: 0 });
    return res;
  };
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(`${base}/login`);
  // Errors from Google are mapped to fixed messages (the query string is attacker-controllable).
  if (sp.get("error")) {
    const code = sp.get("error");
    const msg = code === "access_denied" ? "Google access was not granted." : code === "invalid_scope" ? "Google rejected the requested permissions." : "Google sign-in did not complete. Please try again.";
    // Don't clear an in-progress sign-in cookie for a request that carries no state of ours.
    if (!sp.get("state")) return NextResponse.redirect(`${base}/settings/integrations/google?${new URLSearchParams({ error: msg })}`);
    return back({ error: msg });
  }
  try {
    const r = await completeAuth({ code: sp.get("code") ?? "", state: sp.get("state") ?? "", cookie: req.cookies.get(OAUTH_COOKIE)?.value, userId: user.id });
    return back({ companyId: r.companyId, connected: r.connected.join(","), ...(r.missing.length ? { missing: r.missing.join(",") } : {}) });
  } catch (e) {
    return back({ error: (e as Error).message.slice(0, 300) });
  }
}
