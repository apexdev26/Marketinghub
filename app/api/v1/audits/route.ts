import { z } from "zod";
import { withApi, parseBody, pageParams, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { db } from "@/lib/db";
import { auditWebsiteWhere, compareAudits, startWebsiteAudit } from "@/lib/seo/actions";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const compare = sp.get("compare")?.split(",");
  if (compare?.length === 2) return compareAudits(user, compare[0], compare[1]);
  const scope = await getScope(user);
  const { page, pageSize, skip, take } = pageParams(sp, 20);
  const where = { website: auditWebsiteWhere(scope, sp.get("companyId") || undefined), ...(sp.get("websiteId") ? { websiteId: sp.get("websiteId")! } : {}) };
  const [items, total] = await Promise.all([
    db.seoAudit.findMany({ where, orderBy: { startedAt: "desc" }, skip, take, include: { website: { select: { id: true, name: true, url: true, company: { select: { name: true } } } } } }),
    db.seoAudit.count({ where }),
  ]);
  return { items, total, page, pageSize };
});

export const POST = withApi(async (req) => {
  const user = await requireUser();
  await rateLimit(`audit:${user.id}`, 20, 60 * 60_000);
  const { websiteId, maxPages } = await parseBody(req, z.object({ websiteId: z.string(), maxPages: z.coerce.number().int().min(1).max(500).optional() }));
  return startWebsiteAudit(user, websiteId, { maxPages });
});
