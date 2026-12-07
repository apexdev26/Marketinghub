import Link from "next/link";
import { Gauge } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { db } from "@/lib/db";
import { auditWebsiteWhere } from "@/lib/seo/actions";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { AutoRefresh, RunAuditButton, ScheduleSelect } from "./audit-controls";
import { ScoreBadge } from "@/components/seo/score-badge";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";

export const metadata = { title: "SEO audits" };

const STATUS_TONE = { QUEUED: "slate", RUNNING: "blue", COMPLETED: "green", FAILED: "red" } as const;

export default async function AuditsPage() {
  const user = await requirePageUser();
  const scope = await getScope(user);
  const companyId = await getActiveCompanyId(user);
  const websites = await db.website.findMany({
    where: auditWebsiteWhere(scope, companyId),
    orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
    include: { company: { select: { name: true } }, seoAudits: { orderBy: { startedAt: "desc" }, take: 2, select: { id: true, status: true, score: true, startedAt: true, pagesCrawled: true, summary: true } } },
  });
  const running = websites.some((w) => w.seoAudits[0] && ["QUEUED", "RUNNING"].includes(w.seoAudits[0].status));
  const canSchedule = user.role !== "MEMBER";

  return (
    <>
      <AutoRefresh active={running} />
      <PageHeader breadcrumb={[{ label: "SEO", href: "/seo" }, { label: "Audits" }]} title="SEO audits & monitoring" description="Technical crawls with broken links, redirects, metadata, indexability, sitemap/robots validation, mobile and PageSpeed checks. Schedule weekly or monthly and compare results." />
      <Card>
        <CardHeader title="Websites" />
        {websites.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Website</Th>
                <Th>Latest audit</Th>
                <Th>Score</Th>
                <Th>Issues</Th>
                <Th>Schedule</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {websites.map((w) => {
                const last = w.seoAudits[0];
                const prev = w.seoAudits[1];
                const sev = (last?.summary as { severity?: Record<string, number> } | null)?.severity;
                const delta = last?.score != null && prev?.score != null ? last.score - prev.score : null;
                return (
                  <tr key={w.id}>
                    <Td>
                      <p className="font-medium">{w.name}</p>
                      <p className="text-xs text-muted">
                        {w.company.name} · {w.url.replace(/^https?:\/\//, "")}
                      </p>
                    </Td>
                    <Td>
                      {last ? (
                        <Link href={`/seo/audits/${last.id}`} className="text-sm hover:text-brand-600">
                          <Badge tone={STATUS_TONE[last.status as keyof typeof STATUS_TONE] ?? "slate"}>{last.status.toLowerCase()}</Badge>
                          <span className="ml-2 text-xs text-muted">
                            {fmtDateTime(last.startedAt)} · {last.pagesCrawled} pages
                          </span>
                        </Link>
                      ) : (
                        <span className="text-xs text-muted">Never audited</span>
                      )}
                    </Td>
                    <Td>
                      <span className="flex items-center gap-2">
                        <ScoreBadge score={last?.score ?? null} />
                        {delta != null && delta !== 0 && <span className={cn("text-xs font-medium", delta > 0 ? "text-emerald-600" : "text-rose-600")}>{delta > 0 ? `+${delta}` : delta}</span>}
                      </span>
                    </Td>
                    <Td className="text-xs">
                      {sev ? (
                        <span className="flex gap-1">
                          <Badge tone="red">{sev.error} errors</Badge>
                          <Badge tone="amber">{sev.warning} warnings</Badge>
                        </span>
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td>
                      {canSchedule ? <ScheduleSelect websiteId={w.id} value={w.auditFrequency} /> : <span className="text-xs">{w.auditFrequency.toLowerCase()}</span>}
                      {w.nextAuditAt && <p className="mt-0.5 text-[11px] text-muted">Next: {fmtDate(w.nextAuditAt)}</p>}
                    </Td>
                    <Td className="text-right">
                      <RunAuditButton websiteId={w.id} url={w.url} defaultMax={w.maxAuditPages} disabled={!!last && ["QUEUED", "RUNNING"].includes(last.status)} />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={<Gauge className="size-5" />} title="No websites" description="Add websites on a company's Websites tab first." />
        )}
      </Card>
    </>
  );
}
