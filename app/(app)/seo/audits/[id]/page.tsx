import { notFound } from "next/navigation";
import { CheckCircle2, Download, XCircle } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getAudit } from "@/lib/seo/actions";
import { ApiError } from "@/lib/errors";
import { db } from "@/lib/db";
import { ISSUE_TYPES } from "@/lib/seo/issues";
import { Badge, Card, CardHeader, PageHeader, SourceBadge, buttonClass } from "@/components/ui";
import { ScoreBadge } from "@/components/seo/score-badge";
import { AutoRefresh } from "../audit-controls";
import { ComparePanel, ImportPagesButton, IssueRow } from "./audit-client";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "SEO audit" };

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function AuditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const a = await getAudit(user, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const running = a.status === "QUEUED" || a.status === "RUNNING";
  const [byType, others] = await Promise.all([
    db.seoAuditIssue.groupBy({ by: ["type", "severity"], where: { auditId: id }, _count: true }),
    db.seoAudit.findMany({ where: { websiteId: a.websiteId, status: "COMPLETED", id: { not: id } }, orderBy: { startedAt: "desc" }, take: 12, select: { id: true, startedAt: true, score: true } }),
  ]);
  const s = (a.summary ?? {}) as any;
  const groups = new Map<string, { type: string; severity: string; count: number }[]>();
  for (const b of byType) {
    const g = ISSUE_TYPES[b.type]?.group ?? "Other";
    groups.set(g, [...(groups.get(g) ?? []), { type: b.type, severity: b.severity, count: b._count }]);
  }
  const sevOrder = { error: 0, warning: 1, notice: 2 } as Record<string, number>;
  const ps = s.pageSpeed;

  return (
    <>
      <AutoRefresh active={running} />
      <PageHeader
        breadcrumb={[{ label: "SEO", href: "/seo" }, { label: "Audits", href: "/seo/audits" }, { label: a.website.company.name }]}
        title={`Audit: ${a.website.url.replace(/^https?:\/\//, "")}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={a.status === "COMPLETED" ? "green" : a.status === "FAILED" ? "red" : "blue"}>{a.status.toLowerCase()}</Badge>
            <SourceBadge source="API" />
            <span className="text-xs">
              Started {fmtDateTime(a.startedAt)}
              {a.finishedAt && ` · finished ${fmtDateTime(a.finishedAt)}`} · {a.scheduled ? "scheduled" : "manual"} · max {a.maxPages} pages
            </span>
          </span>
        }
        actions={
          a.status === "COMPLETED" && (
            <>
              <ImportPagesButton auditId={id} />
              <a className={buttonClass("secondary")} href={`/api/v1/audits/${id}/export?format=xlsx&pages=1`}>
                <Download className="size-4" /> Crawled pages
              </a>
              <a className={buttonClass("secondary")} href={`/api/v1/audits/${id}/export?format=xlsx`}>
                <Download className="size-4" /> Issues
              </a>
            </>
          )
        }
      />

      {running && (
        <Card className="mb-6 p-6">
          <p className="text-sm font-medium">Crawling… {a.pagesCrawled} of up to {a.maxPages} pages</p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full animate-pulse rounded-full bg-brand-500" style={{ width: `${Math.max(4, Math.min(100, (a.pagesCrawled / a.maxPages) * 100))}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted">This page refreshes automatically. You can leave — you&apos;ll get a notification when it&apos;s done.</p>
        </Card>
      )}
      {a.status === "FAILED" && <Card className="mb-6 border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">Audit failed: {a.error}</Card>}

      {a.status === "COMPLETED" && (
        <>
          <div className="grid gap-4 xl:grid-cols-[auto_1fr]">
            <Card className="flex items-center gap-5 p-5">
              <ScoreBadge score={a.score} size="lg" />
              <div>
                <p className="text-sm font-semibold">Site health score</p>
                <p className="text-xs text-muted">{a.pagesCrawled} pages crawled{s.truncated && " (limit reached)"}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  <Badge tone="red">{s.severity?.error ?? 0} errors</Badge>
                  <Badge tone="amber">{s.severity?.warning ?? 0} warnings</Badge>
                  <Badge>{s.severity?.notice ?? 0} notices</Badge>
                </div>
              </div>
            </Card>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card className="p-4">
                <p className="text-xs text-muted">HTTP status</p>
                <div className="mt-1 flex flex-wrap gap-1 text-xs">
                  {Object.entries(s.statusBuckets ?? {}).map(([k, v]) => (
                    <Badge key={k} tone={k === "2xx" ? "green" : k === "3xx" ? "blue" : "red"}>
                      {k}: {v as number}
                    </Badge>
                  ))}
                </div>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted">robots.txt</p>
                <p className="mt-1 flex items-center gap-1 text-sm font-medium">
                  {s.robots?.found ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-rose-500" />}
                  {s.robots?.found ? `${s.robots.disallow.length} disallow rule(s)` : "Not found"}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted">XML sitemap</p>
                <p className="mt-1 flex items-center gap-1 text-sm font-medium">
                  {s.sitemap?.found ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-rose-500" />}
                  {s.sitemap?.found ? `${s.sitemap.urls} URLs` : "Not found"}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted">Homepage PageSpeed (mobile)</p>
                {ps?.error ? (
                  <p className="mt-1 line-clamp-3 text-xs text-amber-700" title={ps.error}>
                    Unavailable{/quota/i.test(ps.error) ? " — Google's shared quota is used up; add a PageSpeed API key in Integrations" : `: ${String(ps.error).slice(0, 80)}`}
                  </p>
                ) : ps ? (
                  <p className="mt-1 text-sm font-medium">
                    {ps.performance ?? "—"}/100 <span className="text-xs text-muted">LCP {ps.lab?.lcpMs ? `${(ps.lab.lcpMs / 1000).toFixed(1)}s` : "—"}</span>
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted">—</p>
                )}
              </Card>
            </div>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              {[...groups.entries()].length === 0 && <Card className="p-6 text-sm text-muted">No issues found. 🎉</Card>}
              {[...groups.entries()].map(([g, list]) => (
                <Card key={g}>
                  <CardHeader title={g} />
                  <ul>
                    {list
                      .sort((x, y) => sevOrder[x.severity] - sevOrder[y.severity] || y.count - x.count)
                      .map((i) => (
                        <IssueRow key={i.type} auditId={id} type={i.type} count={i.count} severity={i.severity} companyId={a.website.companyId} websiteUrl={a.website.url} canAssign={can(user.role, "task.assign")} userId={user.id} />
                      ))}
                  </ul>
                </Card>
              ))}
            </div>
            <Card className="h-fit">
              <CardHeader title="Compare with another audit" description="Weekly / monthly comparison" />
              <div className="p-5">
                <ComparePanel auditId={id} others={JSON.parse(JSON.stringify(others))} />
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
