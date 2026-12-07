import { withApi, pageNum } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { adInsights, listAds } from "@/lib/competitors/ads";

/** GET /competitor-ads?companyId=&competitorId=&platform=META|GOOGLE&status=active|inactive&theme=&q=&skip=&take=  (+ &insights=1) */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  if (sp.insights === "1") return adInsights(user, { companyId: sp.companyId || undefined, competitorId: sp.competitorId || undefined });
  return listAds(user, {
    companyId: sp.companyId || undefined,
    competitorId: sp.competitorId || undefined,
    platform: sp.platform,
    status: sp.status === "active" || sp.status === "inactive" ? sp.status : undefined,
    theme: sp.theme || undefined,
    q: sp.q || undefined,
    take: pageNum(sp.take ?? null, 500),
    skip: pageNum(sp.skip ?? null),
  });
});
