import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { ApiError } from "@/lib/errors";
import { completeMetaAuth, META_OAUTH_COOKIE, MetaError, type MetaAuthError } from "@/lib/meta/oauth";

/** Facebook redirects here after login. Always lands the admin back on the Meta settings page with a status message. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const base = (process.env.APP_URL ?? req.nextUrl.origin).replace(/\/$/, "");
  const back = (params: Record<string, string>) => {
    const res = NextResponse.redirect(`${base}/settings/integrations/meta?${new URLSearchParams(params)}`);
    res.cookies.set(META_OAUTH_COOKIE, "", { path: "/api/v1/oauth/meta", maxAge: 0 });
    return res;
  };
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(`${base}/login`);
  // Only error CODES travel in the URL; the settings page maps them to fixed text (the query string is attacker-controllable).
  if (sp.get("error") || sp.get("error_reason")) {
    const code: MetaAuthError = sp.get("error_reason") === "user_denied" || sp.get("error") === "access_denied" ? "denied" : "incomplete";
    if (!sp.get("state")) return NextResponse.redirect(`${base}/settings/integrations/meta?${new URLSearchParams({ error: code })}`);
    return back({ error: code });
  }
  try {
    const r = await completeMetaAuth({ code: sp.get("code") ?? "", state: sp.get("state") ?? "", cookie: req.cookies.get(META_OAUTH_COOKIE)?.value, userId: user.id });
    return back({ companyId: r.companyId, connected: r.connected.join(","), ...(r.missing.length ? { missing: r.missing.join(",") } : {}) });
  } catch (e) {
    const code: MetaAuthError = e instanceof MetaError ? "meta" : e instanceof ApiError ? (e.status === 403 ? "user" : /expired or was already used/.test(e.message) ? "state" : /different Meta app|token/i.test(e.message) ? "token" : "failed") : "failed";
    if (code === "failed") console.error("[meta oauth] callback failed:", (e as Error).message);
    return back({ error: code });
  }
}
