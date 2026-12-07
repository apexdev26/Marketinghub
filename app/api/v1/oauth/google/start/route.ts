import { NextResponse } from "next/server";
import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { buildAuthRequest, OAUTH_COOKIE } from "@/lib/google/oauth";
import { isGoogleProduct } from "@/lib/google/endpoints";

/** GET /api/v1/oauth/google/start?companyId=…&products=ga4,gsc,gbp → redirect to Google's consent screen (Super Admin). */
export const GET = withApi(async (req) => {
  const user = await requireUser("integration.manage");
  const sp = req.nextUrl.searchParams;
  const companyId = sp.get("companyId") ?? "";
  if (!(await db.company.findFirst({ where: { id: companyId, archivedAt: null } }))) throw badRequest("Select a company");
  const products = [...new Set((sp.get("products") ?? "").split(","))].filter(isGoogleProduct);
  const { url, cookie } = buildAuthRequest(user.id, companyId, products);
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_COOKIE, cookie, { httpOnly: true, sameSite: "lax", secure: (process.env.APP_URL ?? "").startsWith("https://"), path: "/api/v1/oauth/google", maxAge: 600 });
  return res;
});
