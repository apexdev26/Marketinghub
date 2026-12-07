import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { getAudit, importPagesFromAudit } from "@/lib/seo/actions";
import { exportRows } from "@/lib/export";
import { ISSUE_TYPES } from "@/lib/seo/issues";

type P = { id: string; action: string };

/** GET /audits/:id/export?format=csv|xlsx[&pages=1] */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.action !== "export") throw notFound("Action");
  const a = await getAudit(user, params.id);
  const format = req.nextUrl.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const stamp = a.startedAt.toISOString().slice(0, 10);
  if (req.nextUrl.searchParams.get("pages") === "1") {
    const pages = await db.seoAuditPage.findMany({ where: { auditId: a.id }, orderBy: { url: "asc" } });
    return exportRows(pages, [
      { header: "URL", value: (p) => p.url },
      { header: "Status", value: (p) => p.statusCode },
      { header: "Redirects to", value: (p) => p.redirectTo },
      { header: "Depth", value: (p) => p.depth },
      { header: "Response ms", value: (p) => p.loadMs },
      { header: "Title", value: (p) => p.title },
      { header: "Meta description", value: (p) => p.metaDescription },
      { header: "H1 count", value: (p) => p.h1Count },
      { header: "Words", value: (p) => p.wordCount },
      { header: "Canonical", value: (p) => p.canonical },
      { header: "Noindex", value: (p) => (p.noindex ? "Yes" : "No") },
      { header: "Images missing ALT", value: (p) => p.imagesMissingAlt },
      { header: "Internal links", value: (p) => p.internalLinks },
      { header: "External links", value: (p) => p.externalLinks },
    ], format, `crawl-${stamp}`);
  }
  const issues = await db.seoAuditIssue.findMany({ where: { auditId: a.id }, orderBy: [{ severity: "asc" }, { type: "asc" }] });
  return exportRows(issues, [
    { header: "Severity", value: (i) => i.severity },
    { header: "Issue", value: (i) => ISSUE_TYPES[i.type]?.label ?? i.type },
    { header: "URL", value: (i) => i.url },
    { header: "Detail", value: (i) => i.detail },
    { header: "How to fix", value: (i) => ISSUE_TYPES[i.type]?.fix },
  ], format, `seo-audit-issues-${stamp}`);
});

export const POST = withApi<P>(async (_req, { params }) => {
  const user = await requireUser();
  if (params.action === "import-pages") return importPagesFromAudit(user, params.id);
  throw notFound("Action");
});
