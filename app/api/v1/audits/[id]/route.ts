import { withApi, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getAudit } from "@/lib/seo/actions";

/** Audit with issue counts by type; `type=` lists that type's issues (paged); `pages=1` lists crawled pages. */
export const GET = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser();
  const a = await getAudit(user, params.id);
  const sp = req.nextUrl.searchParams;
  const { page, pageSize, skip, take } = pageParams(sp, 50);
  const type = sp.get("type");
  const byType = await db.seoAuditIssue.groupBy({ by: ["type", "severity"], where: { auditId: a.id }, _count: true });
  const issues = type ? await db.seoAuditIssue.findMany({ where: { auditId: a.id, type }, orderBy: [{ url: "asc" }, { id: "asc" }], skip, take }) : [];
  const pages = sp.get("pages") === "1" ? await db.seoAuditPage.findMany({ where: { auditId: a.id }, orderBy: [{ statusCode: "desc" }, { url: "asc" }], skip, take }) : [];
  return { audit: a, byType: byType.map((b) => ({ type: b.type, severity: b.severity, count: b._count })), issues, pages, page, pageSize };
});
