import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import type { Prisma } from "@prisma/client";
import { getRecord, scopeWhere } from "@/lib/seo/records";
import { getScope } from "@/lib/auth/scope";
import { RESOURCES } from "@/lib/seo/defs";
import { ApiError } from "@/lib/errors";
import { db } from "@/lib/db";
import { Badge, Card, CardHeader, PageHeader, PriorityBadge, SourceBadge, StatusBadge } from "@/components/ui";
import { NewTaskButton } from "@/components/forms/task-form";
import { AnalyzeButtons, Checklist, PageSpeedPanel, Recommendations } from "./page-client";
import { EditPageButton } from "./edit-page";
import { fmtDate, fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Page workspace" };

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function PageWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const page: any = await getRecord(user, RESOURCES.pages, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const [checklist, keywords] = await Promise.all([
    db.seoChecklistItem.findMany({ where: { pageId: id }, orderBy: { sort: "asc" } }),
    // Same company + viewer's scope only (page URLs aren't tied to a domain, so never match across tenants).
    db.keyword.findMany({ where: { AND: [{ companyId: page.companyId }, scopeWhere(RESOURCES.keywords, await getScope(user)) as Prisma.KeywordWhereInput, { OR: [{ pageId: id }, { targetUrl: page.url }] }] }, select: { id: true, keyword: true, searchVolume: true, currentPosition: true, source: true }, take: 50 }),
  ]);
  const a = page.analysis as any;
  const canEdit = user.role !== "MEMBER" || !page.assigneeId || page.assigneeId === user.id;
  const failing = (a?.recommendations ?? []).filter((r: any) => r.severity !== "ok");

  const planned: [string, string | null, string | null][] = [
    ["Title tag", page.title, a?.title],
    ["Meta description", page.metaDescription, a?.metaDescription],
    ["H1", page.h1, a?.h1?.[0] ?? null],
    ["Canonical", page.canonicalUrl, a?.canonical],
  ];

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "SEO", href: "/seo" }, { label: "On-page SEO", href: "/seo/pages" }, { label: page.company.name }]}
        title={
          <a href={page.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-2 hover:text-brand-700">
            {page.url.replace(/^https?:\/\/(www\.)?/, "")} <ExternalLink className="size-4 opacity-50" />
          </a>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={page.status} />
            <PriorityBadge priority={page.priority} />
            {page.pageType && <Badge>{page.pageType}</Badge>}
            <span className="text-xs">Owner: {page.assignee?.fullName ?? "unassigned"} · Completed {fmtDate(page.completedAt)}</span>
          </span>
        }
        actions={
          <>
            <AnalyzeButtons pageId={id} hasAnalysis={!!a} />
            {canEdit && <EditPageButton page={JSON.parse(JSON.stringify(page))} currentUserId={user.id} isMember={user.role === "MEMBER"} />}
            <NewTaskButton
              canAssign={can(user.role, "task.assign")}
              currentUserId={user.id}
              defaultCompanyId={page.companyId}
              label="Create task"
              prefill={{ title: `Optimise ${page.url.replace(/^https?:\/\/(www\.)?/, "")}`, category: "On-Page SEO", projectId: page.projectId, description: failing.length ? `Live analysis findings:\n${failing.map((r: any) => `- ${r.message}`).join("\n")}` : `Work through the on-page checklist for ${page.url}` }}
            />
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Recommendations" description={a ? `Live analysis · ${fmtDateTime(page.analyzedAt)} · HTTP ${a.statusCode} · ${a.loadMs} ms` : "Run “Analyse page” to fetch the live page"} action={a && <SourceBadge source="API" />} />
            <div className="p-5">{a ? <Recommendations recs={a.recommendations} /> : <p className="text-sm text-muted">No analysis yet.</p>}</div>
          </Card>

          <Card>
            <CardHeader title="SEO checklist" />
            <div className="p-5">
              <Checklist pageId={id} items={checklist} autoChecks={a?.autoChecks} canEdit={canEdit} />
            </div>
          </Card>

          <Card>
            <CardHeader title="Page speed & Core Web Vitals" />
            <div className="p-5">
              <PageSpeedPanel data={page.pageSpeed} />
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Planned vs live" description="Planned values are what the team intends; live values come from the last analysis." />
            <dl className="divide-y divide-line text-sm">
              {planned.map(([label, plan, live]) => (
                <div key={label} className="px-5 py-3">
                  <dt className="text-xs font-medium text-muted">{label}</dt>
                  <dd className="mt-1">
                    <span className="block break-words">{plan || <span className="text-slate-400">— not set</span>}</span>
                    {a && live !== plan && (
                      <span className="mt-1 block break-words text-xs text-slate-500">
                        Live: {live || <i>missing</i>} {live && <span className="text-[10px]">({live.length} chars)</span>}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
              <div className="px-5 py-3">
                <dt className="text-xs font-medium text-muted">Target keyword</dt>
                <dd className="mt-1">{page.targetKeyword ?? <span className="text-slate-400">—</span>}</dd>
              </div>
            </dl>
          </Card>

          {a && (
            <Card>
              <CardHeader title="Page facts" />
              <dl className="grid grid-cols-2 gap-3 p-5 text-sm">
                {[
                  ["Words", a.wordCount],
                  ["H1 / H2 / H3", `${a.h1.length} / ${a.h2.length} / ${a.h3.length}`],
                  ["Images missing ALT", `${a.imagesMissingAltCount} of ${a.images}`],
                  ["Internal links", a.internalLinkCount],
                  ["External links", a.externalLinkCount],
                  ["Indexable", a.noindex ? "No (noindex)" : "Yes"],
                  ["Mobile viewport", a.viewport ? "Yes" : "No"],
                  ["Language", a.lang ?? "—"],
                ].map(([k, v]) => (
                  <div key={k as string}>
                    <dt className="text-xs text-muted">{k as string}</dt>
                    <dd className="font-medium">{String(v)}</dd>
                  </div>
                ))}
                <div className="col-span-2">
                  <dt className="text-xs text-muted">Schema types</dt>
                  <dd className="mt-1 flex flex-wrap gap-1">{a.schemaTypes.length ? a.schemaTypes.map((s: string) => <Badge key={s} tone="indigo">{s}</Badge>) : "None"}</dd>
                </div>
                {a.h2.length > 0 && (
                  <div className="col-span-2">
                    <dt className="text-xs text-muted">Heading outline</dt>
                    <dd className="mt-1 space-y-0.5 text-xs text-slate-700">
                      {a.h1.map((h: string, i: number) => <p key={`1${i}`} className="font-semibold">H1 · {h}</p>)}
                      {a.h2.slice(0, 12).map((h: string, i: number) => <p key={`2${i}`} className="pl-3">H2 · {h}</p>)}
                    </dd>
                  </div>
                )}
                {a.imagesMissingAlt.length > 0 && (
                  <div className="col-span-2">
                    <dt className="text-xs text-muted">Images without ALT</dt>
                    <dd className="mt-1 max-h-28 space-y-0.5 overflow-y-auto text-[11px] text-slate-600 scrollbar-thin">
                      {a.imagesMissingAlt.map((s: string, i: number) => <p key={i} className="truncate">{s}</p>)}
                    </dd>
                  </div>
                )}
              </dl>
            </Card>
          )}

          <Card>
            <CardHeader title={`Mapped keywords (${keywords.length})`} action={<Link href={`/seo/keywords?q=${encodeURIComponent(page.url)}`} className="text-xs font-medium text-brand-600">Keywords</Link>} />
            {keywords.length ? (
              <ul className="divide-y divide-line text-sm">
                {keywords.map((k) => (
                  <li key={k.id} className="flex items-center justify-between gap-2 px-5 py-2">
                    <span className="truncate">{k.keyword}</span>
                    <span className="text-xs text-muted">{k.searchVolume?.toLocaleString() ?? "—"} vol · rank {k.currentPosition ?? "—"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">Map keywords to this page by setting their “Mapped page URL”.</p>
            )}
          </Card>
          {page.notes && (
            <Card className="p-5">
              <p className="mb-1 text-xs font-medium text-muted">Notes</p>
              <p className="whitespace-pre-wrap text-sm">{page.notes}</p>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
