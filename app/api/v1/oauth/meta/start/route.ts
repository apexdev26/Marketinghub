import { NextResponse } from "next/server";
import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { buildMetaAuth, META_OAUTH_COOKIE } from "@/lib/meta/oauth";
import { isMetaProduct } from "@/lib/meta/endpoints";

/** GET /api/v1/oauth/meta/start?companyId=…&products=pages,ads → redirect to Facebook Login (Super Admin). */
export const GET = withApi(async (req) => {
  const user = await requireUser("integration.manage");
  const sp = req.nextUrl.searchParams;
  const companyId = sp.get("companyId") ?? "";
  if (!(await db.company.findFirst({ where: { id: companyId, archivedAt: null } }))) throw badRequest("Select a company");
  const products = [...new Set((sp.get("products") ?? "").split(","))].filter(isMetaProduct);
  const { url, cookie } = buildMetaAuth(user.id, companyId, products);
  const res = NextResponse.redirect(url);
  res.cookies.set(META_OAUTH_COOKIE, cookie, { httpOnly: true, sameSite: "lax", secure: (process.env.APP_URL ?? "").startsWith("https://"), path: "/api/v1/oauth/meta", maxAge: 600 });
  return res;
});
