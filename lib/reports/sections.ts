import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { adKpis } from "@/lib/ads/mappers";
import { keywordGap } from "@/lib/competitors/gap-core";
import { researchLocation } from "@/lib/competitors/research";
import { hostOf } from "@/lib/competitors/domains";
import { addDays, bucketKeys, bucketer, type Period } from "./period";
import { SECTIONS, type Chart, type Kpi, type SectionData, type SectionKey, type Table } from "./catalogue";

/** Who/what a report covers. `companyIds` are already access-checked. */
export type RScope = { type: string; companyIds: string[]; websiteId?: string; projectId?: string; campaign?: string; userId?: string; label: string; /** Members: only tasks they can see in the task list. */ taskFilter?: Prisma.TaskWhereInput; /** Members: SEO records as in the SEO trackers (no project, their projects, or assigned to them). */ seoFilter?: Record<string, unknown> };

const LIVE = ["PUBLISHED", "VERIFIED"] as const;
const n = (v: unknown) => (v == null ? null : Number(v));
const r2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100);
const day = (d: Date) => ({ gte: d, lte: d });
const dRange = (a: Date, b: Date) => ({ gte: a, lte: b }); // @db.Date columns
const tRange = (a: Date, b: Date) => ({ gte: a, lt: addDays(b, 1) }); // timestamps: whole days
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
void day;

function section(key: SectionKey, source: string): SectionData {
  return { key, title: SECTIONS[key].label, source, available: true, kpis: [], charts: [], tables: [], notes: [] };
}
const unavailable = (key: SectionKey, why: string): SectionData => ({ ...section(key, "—"), available: false, empty: why });

/** Count events per chart bucket across the period (missing buckets = 0). */
function series(p: Period, dates: Date[], label: string, title: string): Chart {
  const b = bucketer(p);
  const counts = new Map<string, number>();
  for (const d of dates) counts.set(b.of(d), (counts.get(b.of(d)) ?? 0) + 1);
  return { title: `${title} (per ${b.unit})`, kind: "bar", keys: [{ key: "v", label }], points: bucketKeys(p).map((k) => ({ x: k, v: counts.get(k) ?? 0 })) };
}

// Where-clause helpers per record type.
const companyIn = (s: RScope) => ({ companyId: { in: s.companyIds } });
function seoWhere(s: RScope, opts: { website?: boolean; campaign?: boolean } = {}) {
  const w: Record<string, unknown> = { ...companyIn(s) };
  if (s.websiteId && opts.website) w.websiteId = s.websiteId;
  if (s.projectId) w.projectId = s.projectId;
  if (s.campaign && opts.campaign) w.campaignType = s.campaign;
  if (s.userId) w.assigneeId = s.userId;
  if (s.seoFilter) w.AND = [s.seoFilter];
  return w;
}
function taskWhere(s: RScope): Prisma.TaskWhereInput {
  return { ...companyIn(s), ...(s.projectId ? { projectId: s.projectId } : {}), ...(s.websiteId ? { project: { websiteId: s.websiteId } } : {}), ...(s.userId ? { assigneeId: s.userId } : {}), ...(s.taskFilter ? { AND: [s.taskFilter] } : {}) };
}

// ───────────────────────── work & people ─────────────────────────

async function work(s: RScope, p: Period): Promise<SectionData> {
  if (s.type === "campaign") return unavailable("work", "Tasks aren't tagged by SEO campaign.");
  const sec = section("work", "Tasks in this workspace");
  const w = taskWhere(s);
  const [done, donePrev, created, pending, overdue, doneList, pendingList] = await Promise.all([
    db.task.count({ where: { ...w, status: "COMPLETED", completedAt: tRange(p.start, p.end) } }),
    db.task.count({ where: { ...w, status: "COMPLETED", completedAt: tRange(p.prevStart, p.prevEnd) } }),
    db.task.count({ where: { ...w, createdAt: tRange(p.start, p.end) } }),
    db.task.count({ where: { ...w, status: { not: "COMPLETED" } } }),
    db.task.count({ where: { ...w, status: { not: "COMPLETED" }, dueDate: { lt: addDays(p.end, 1) } } }),
    db.task.findMany({ where: { ...w, status: "COMPLETED", completedAt: tRange(p.start, p.end) }, orderBy: { completedAt: "desc" }, take: 50, select: { title: true, category: true, completedAt: true, dueDate: true, company: { select: { name: true } }, assignee: { select: { fullName: true } } } }),
    db.task.findMany({ where: { ...w, status: { not: "COMPLETED" } }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }], take: 50, select: { title: true, status: true, dueDate: true, company: { select: { name: true } }, assignee: { select: { fullName: true } } } }),
  ]);
  const doneDates = await db.task.findMany({ where: { ...w, status: "COMPLETED", completedAt: tRange(p.start, p.end) }, select: { completedAt: true }, take: 5000 });
  sec.kpis = [
    { label: "Tasks completed", value: done, prev: donePrev },
    { label: "Tasks created", value: created },
    { label: "Pending now", value: pending },
    { label: "Overdue (due by period end)", value: overdue, invert: true },
  ];
  sec.charts = [series(p, doneDates.map((t) => t.completedAt!), "Completed", "Tasks completed")];
  sec.tables = [
    { title: "Completed tasks", columns: [{ key: "title", label: "Task" }, { key: "company", label: "Company" }, { key: "category", label: "Category" }, { key: "assignee", label: "Assignee" }, { key: "completed", label: "Completed" }, { key: "onTime", label: "On time" }], rows: doneList.map((t) => ({ title: t.title, company: t.company.name, category: t.category, assignee: t.assignee?.fullName ?? null, completed: ymd(t.completedAt), onTime: t.dueDate ? (t.completedAt! <= addDays(t.dueDate, 1) ? "yes" : "late") : "—" })), total: done },
    { title: "Pending tasks", columns: [{ key: "title", label: "Task" }, { key: "company", label: "Company" }, { key: "status", label: "Status" }, { key: "assignee", label: "Assignee" }, { key: "due", label: "Due" }], rows: pendingList.map((t) => ({ title: t.title, company: t.company.name, status: t.status.replace(/_/g, " ").toLowerCase(), assignee: t.assignee?.fullName ?? null, due: ymd(t.dueDate) })), total: pending },
  ];
  return sec;
}

async function productivity(s: RScope, p: Period): Promise<SectionData> {
  if (s.type === "campaign") return unavailable("productivity", "Productivity is reported per company, project or employee.");
  const sec = section("productivity", "Tasks & SEO records in this workspace");
  const w = taskWhere(s);
  const [cur, prev, open] = await Promise.all([
    db.task.findMany({ where: { ...w, status: "COMPLETED", completedAt: tRange(p.start, p.end), assigneeId: { not: null } }, select: { assigneeId: true, dueDate: true, completedAt: true, actualHours: true } }),
    db.task.groupBy({ by: ["assigneeId"], where: { ...w, status: "COMPLETED", completedAt: tRange(p.prevStart, p.prevEnd), assigneeId: { not: null } }, _count: true }),
    db.task.findMany({ where: { ...w, status: { not: "COMPLETED" }, assigneeId: { not: null } }, select: { assigneeId: true, dueDate: true } }),
  ]);
  const seo = (model: "backlink" | "guestPost" | "citation", field: string, statuses: string[]) =>
    (db[model] as unknown as { groupBy(a: unknown): Promise<{ assigneeId: string | null; _count: number }[]> }).groupBy({ by: ["assigneeId"], where: { ...seoWhere(s, { website: model === "backlink" }), [field]: tRange(p.start, p.end), status: { in: statuses }, assigneeId: { not: null } }, _count: true });
  const [bl, gp, ct, ai] = await Promise.all([
    seo("backlink", "publishedAt", [...LIVE]),
    seo("guestPost", "publishedAt", [...LIVE]),
    seo("citation", "liveAt", ["LIVE"]),
    db.aiGeneration.groupBy({ by: ["createdById"], where: { companyId: { in: s.companyIds }, createdAt: tRange(p.start, p.end), status: "APPROVED", ...(s.userId ? { createdById: s.userId } : {}) }, _count: true }),
  ]);
  const ids = [...new Set([...cur.map((t) => t.assigneeId!), ...open.map((t) => t.assigneeId!), ...bl.map((x) => x.assigneeId!), ...gp.map((x) => x.assigneeId!), ...ct.map((x) => x.assigneeId!), ...ai.map((x) => x.createdById)])];
  const users = new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, designation: true } })).map((u) => [u.id, u]));
  const today = new Date();
  const rows = ids.map((id) => {
    const mine = cur.filter((t) => t.assigneeId === id);
    const dated = mine.filter((t) => t.dueDate);
    const onTime = dated.filter((t) => t.completedAt! <= addDays(t.dueDate!, 1)).length;
    const hours = mine.reduce((a, t) => a + (t.actualHours ?? 0), 0);
    return {
      employee: users.get(id)?.fullName ?? "—",
      role: users.get(id)?.designation ?? null,
      completed: mine.length,
      prevCompleted: prev.find((x) => x.assigneeId === id)?._count ?? 0,
      onTimeRate: dated.length ? Math.round((onTime / dated.length) * 100) : null,
      hours: mine.some((t) => t.actualHours != null) ? Math.round(hours * 10) / 10 : null,
      pending: open.filter((t) => t.assigneeId === id).length,
      overdue: open.filter((t) => t.assigneeId === id && t.dueDate && t.dueDate < today).length,
      backlinks: bl.find((x) => x.assigneeId === id)?._count ?? 0,
      guestPosts: gp.find((x) => x.assigneeId === id)?._count ?? 0,
      citations: ct.find((x) => x.assigneeId === id)?._count ?? 0,
      aiApproved: ai.find((x) => x.createdById === id)?._count ?? 0,
    };
  }).sort((a, b) => b.completed - a.completed || a.employee.localeCompare(b.employee));
  const dated = cur.filter((t) => t.dueDate);
  sec.kpis = [
    { label: "Tasks completed", value: cur.length, prev: prev.reduce((a, x) => a + x._count, 0) },
    { label: "On-time completion", value: dated.length ? dated.filter((t) => t.completedAt! <= addDays(t.dueDate!, 1)).length / dated.length : null, unit: "pct" },
    { label: "Hours logged on completed tasks", value: cur.some((t) => t.actualHours != null) ? Math.round(cur.reduce((a, t) => a + (t.actualHours ?? 0), 0) * 10) / 10 : null, unit: "dec" },
    { label: "People contributing", value: rows.filter((r) => r.completed + r.backlinks + r.guestPosts + r.citations > 0).length },
  ];
  sec.tables = [{ title: "Employee-wise contributions", columns: [{ key: "employee", label: "Employee" }, { key: "completed", label: "Tasks done" }, { key: "prevCompleted", label: "Prev. period" }, { key: "onTimeRate", label: "On time %" }, { key: "hours", label: "Hours" }, { key: "pending", label: "Pending" }, { key: "overdue", label: "Overdue" }, { key: "backlinks", label: "Links live" }, { key: "guestPosts", label: "Guest posts" }, { key: "citations", label: "Citations" }, { key: "aiApproved", label: "AI drafts approved" }], rows }];
  sec.charts = [{ title: "Tasks completed per person", kind: "bar", keys: [{ key: "v", label: "Completed" }], points: rows.slice(0, 15).map((r) => ({ x: r.employee, v: r.completed })) }];
  if (!rows.length) sec.empty = "No assigned work in this period.";
  if (s.websiteId) sec.notes.push("Tasks and backlinks are counted for this website; guest posts, citations and AI drafts aren't linked to a website and are counted company-wide.");
  return sec;
}

// ───────────────────────── SEO work ─────────────────────────

async function onpage(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("onpage", "Page inventory & built-in SEO audits");
  const w = seoWhere(s, { website: true });
  const [total, done, donePeriod, inProgress] = await Promise.all([
    db.seoPage.count({ where: w }),
    db.seoPage.count({ where: { ...w, status: "COMPLETED" } }),
    db.seoPage.count({ where: { ...w, completedAt: tRange(p.start, p.end) } }),
    db.seoPage.count({ where: { ...w, status: { in: ["IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED"] } } }),
  ]);
  const prevDone = await db.seoPage.count({ where: { ...w, completedAt: tRange(p.prevStart, p.prevEnd) } });
  // Website audits describe sites, not a person's work — left out of employee reports.
  const sites = s.userId ? [] : await db.website.findMany({ where: { companyId: { in: s.companyIds }, ...(s.websiteId ? { id: s.websiteId } : {}) }, select: { id: true, name: true, url: true } });
  const rows = [];
  for (const site of sites) {
    const [now, before] = await Promise.all([
      db.seoAudit.findFirst({ where: { websiteId: site.id, status: "COMPLETED", startedAt: { lt: addDays(p.end, 1) } }, orderBy: { startedAt: "desc" }, select: { id: true, score: true, startedAt: true, pagesCrawled: true } }),
      db.seoAudit.findFirst({ where: { websiteId: site.id, status: "COMPLETED", startedAt: { lt: p.start } }, orderBy: { startedAt: "desc" }, select: { score: true } }),
    ]);
    if (!now) continue;
    const sev = await db.seoAuditIssue.groupBy({ by: ["severity"], where: { auditId: now.id }, _count: true });
    rows.push({ website: site.name, url: site.url, audited: ymd(now.startedAt), score: now.score, prevScore: before?.score ?? null, pages: now.pagesCrawled, errors: sev.find((x) => x.severity === "error")?._count ?? 0, warnings: sev.find((x) => x.severity === "warning")?._count ?? 0 });
  }
  const scored = rows.filter((r) => r.score != null);
  sec.kpis = [
    { label: "Pages in the SEO inventory", value: total },
    { label: "Pages optimised (total)", value: done },
    { label: "Optimised in this period", value: donePeriod, prev: prevDone },
    { label: "In progress", value: inProgress },
    { label: "Average audit score", value: scored.length ? Math.round(scored.reduce((a, r) => a + r.score!, 0) / scored.length) : null, prev: scored.some((r) => r.prevScore != null) ? Math.round(scored.filter((r) => r.prevScore != null).reduce((a, r) => a + r.prevScore!, 0) / scored.filter((r) => r.prevScore != null).length) : null },
  ];
  sec.tables = [{ title: "Latest audit per website", columns: [{ key: "website", label: "Website" }, { key: "audited", label: "Audited" }, { key: "score", label: "Score" }, { key: "prevScore", label: "Before period" }, { key: "pages", label: "Pages" }, { key: "errors", label: "Errors" }, { key: "warnings", label: "Warnings" }], rows }];
  if (!total && !rows.length) sec.empty = "No pages or audits yet.";
  return sec;
}

async function backlinks(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("backlinks", "Backlink tracker (manual records + link verification)");
  const w = seoWhere(s, { website: true, campaign: true });
  const [pub, pubPrev, lost, lostPrev, liveCount, liveDomains, pipeline] = await Promise.all([
    db.backlink.findMany({ where: { ...w, status: { in: [...LIVE, "LOST"] }, publishedAt: tRange(p.start, p.end) }, take: 5000, select: { sourceUrl: true, refDomain: true, anchorText: true, authority: true, authorityMetric: true, linkType: true, publishedAt: true, campaignType: true, status: true, cost: true } }),
    db.backlink.count({ where: { ...w, status: { in: [...LIVE, "LOST"] }, publishedAt: tRange(p.prevStart, p.prevEnd) } }),
    // Losses are dated by when verification found them gone (lastCheckedAt moves on every re-check).
    db.backlink.count({ where: { ...w, status: "LOST", lostAt: tRange(p.start, p.end) } }),
    db.backlink.count({ where: { ...w, status: "LOST", lostAt: tRange(p.prevStart, p.prevEnd) } }),
    db.backlink.count({ where: { ...w, status: { in: [...LIVE] } } }),
    db.backlink.groupBy({ by: ["refDomain"], where: { ...w, status: { in: [...LIVE] } }, _min: { publishedAt: true } }),
    db.backlink.groupBy({ by: ["status"], where: w, _count: true }),
  ]);
  const before = new Set(liveDomains.filter((d) => d._min.publishedAt && d._min.publishedAt < p.start).map((d) => d.refDomain));
  const newDomains = new Set(pub.filter((b) => !before.has(b.refDomain)).map((b) => b.refDomain));
  sec.kpis = [
    { label: "Links published", value: pub.length, prev: pubPrev },
    { label: "Live links now", value: liveCount },
    { label: "Referring domains (live)", value: liveDomains.length },
    { label: "New referring domains", value: newDomains.size },
    { label: "Links lost", value: lost, prev: lostPrev, invert: true },
    { label: "Dofollow share (published)", value: pub.length ? pub.filter((b) => b.linkType === "DOFOLLOW").length / pub.length : null, unit: "pct" },
  ];
  sec.charts = [series(p, pub.map((b) => b.publishedAt!), "Published", "Backlink growth")];
  const byCampaign = new Map<string, number>();
  pub.forEach((b) => byCampaign.set(b.campaignType ?? "—", (byCampaign.get(b.campaignType ?? "—") ?? 0) + 1));
  sec.tables = [
    { title: "Links published in the period", columns: [{ key: "domain", label: "Referring domain" }, { key: "url", label: "Source page" }, { key: "anchor", label: "Anchor" }, { key: "type", label: "Type" }, { key: "authority", label: "Authority" }, { key: "campaign", label: "Campaign" }, { key: "published", label: "Published" }], rows: pub.slice(0, 50).map((b) => ({ domain: b.refDomain, url: b.sourceUrl, anchor: b.anchorText, type: b.linkType.toLowerCase(), authority: b.authority == null ? null : `${b.authority}${b.authorityMetric ? ` ${b.authorityMetric}` : ""}`, campaign: b.campaignType, published: ymd(b.publishedAt) })), total: pub.length },
    { title: "By campaign type", columns: [{ key: "campaign", label: "Campaign" }, { key: "links", label: "Links" }], rows: [...byCampaign.entries()].sort((a, b) => b[1] - a[1]).map(([campaign, links]) => ({ campaign, links })) },
    { title: "Pipeline by status (all time)", columns: [{ key: "status", label: "Status" }, { key: "count", label: "Links" }], rows: pipeline.map((x) => ({ status: x.status.replace(/_/g, " ").toLowerCase(), count: x._count })) },
  ];
  return sec;
}

async function guestPosts(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("guest_posts", "Guest post tracker");
  const w = seoWhere(s);
  if (s.campaign && !/guest/i.test(s.campaign)) return unavailable("guest_posts", "Not part of this campaign type.");
  const [pub, prev] = await Promise.all([
    db.guestPost.findMany({ where: { ...w, status: { in: [...LIVE] }, publishedAt: tRange(p.start, p.end) }, select: { title: true, publishedUrl: true, publishedAt: true, cost: true, status: true, site: { select: { domain: true, authority: true } } } }),
    db.guestPost.findMany({ where: { ...w, status: { in: [...LIVE] }, publishedAt: tRange(p.prevStart, p.prevEnd) }, select: { cost: true } }),
  ]);
  const cost = (xs: { cost: unknown }[]) => (xs.some((x) => x.cost != null) ? r2(xs.reduce((a, x) => a + (n(x.cost) ?? 0), 0)) : null);
  const auth = pub.filter((x) => x.site.authority != null);
  sec.kpis = [
    { label: "Guest posts published", value: pub.length, prev: prev.length },
    { label: "Verified", value: pub.filter((x) => x.status === "VERIFIED").length },
    { label: "Spend on published posts", value: cost(pub), prev: cost(prev), unit: "money", invert: true, note: "as recorded on each post" },
    { label: "Average site authority", value: auth.length ? Math.round(auth.reduce((a, x) => a + x.site.authority!, 0) / auth.length) : null },
  ];
  sec.charts = [series(p, pub.map((x) => x.publishedAt!), "Published", "Guest posts published")];
  if (s.websiteId) sec.notes.push("Guest posts aren't linked to a website — these are the company's figures.");
  sec.tables = [{ title: "Published guest posts", columns: [{ key: "site", label: "Site" }, { key: "title", label: "Title" }, { key: "url", label: "URL" }, { key: "authority", label: "Authority" }, { key: "cost", label: "Cost", unit: "money" }, { key: "published", label: "Published" }], rows: pub.slice(0, 50).map((x) => ({ site: x.site.domain, title: x.title, url: x.publishedUrl, authority: x.site.authority, cost: n(x.cost), published: ymd(x.publishedAt) })), total: pub.length }];
  return sec;
}

async function citations(s: RScope, p: Period): Promise<SectionData> {
  if (s.campaign && !/citation|directory/i.test(s.campaign)) return unavailable("citations", "Not part of this campaign type.");
  const sec = section("citations", "Citation tracker");
  const w = seoWhere(s);
  const [liveNow, newLive, prevLive, pending, napIssues] = await Promise.all([
    db.citation.count({ where: { ...w, status: "LIVE" } }),
    db.citation.findMany({ where: { ...w, status: "LIVE", liveAt: tRange(p.start, p.end) }, select: { directory: true, listingUrl: true, liveAt: true, napConsistent: true, authority: true } }),
    db.citation.count({ where: { ...w, status: "LIVE", liveAt: tRange(p.prevStart, p.prevEnd) } }),
    db.citation.count({ where: { ...w, status: { in: ["PENDING", "SUBMITTED"] } } }),
    db.citation.count({ where: { ...w, napConsistent: false } }),
  ]);
  sec.kpis = [
    { label: "New live citations", value: newLive.length, prev: prevLive },
    { label: "Live citations (total)", value: liveNow },
    { label: "Pending / submitted", value: pending },
    { label: "NAP inconsistencies", value: napIssues, invert: true },
  ];
  if (s.websiteId) sec.notes.push("Citations aren't linked to a website — these are the company's figures.");
  sec.tables = [{ title: "Citations that went live", columns: [{ key: "directory", label: "Directory" }, { key: "url", label: "Listing" }, { key: "nap", label: "NAP consistent" }, { key: "live", label: "Live since" }], rows: newLive.map((c) => ({ directory: c.directory, url: c.listingUrl, nap: c.napConsistent == null ? "—" : c.napConsistent ? "yes" : "no", live: ymd(c.liveAt) })), total: newLive.length }];
  return sec;
}

async function keywords(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("keywords", "Rank tracking (API checks & manual entries)");
  const kws = await db.keyword.findMany({ where: seoWhere(s, { website: true }), select: { id: true, keyword: true, searchVolume: true, location: true }, take: 3000 });
  if (!kws.length) return { ...sec, empty: "No keywords tracked." };
  // Latest check on or before each boundary, looking back at most 120 days before the period (older checks are stale).
  const ranks = await db.keywordRanking.findMany({ where: { keywordId: { in: kws.map((k) => k.id) }, date: { gte: addDays(p.start, -120), lte: p.end } }, orderBy: { date: "desc" }, select: { keywordId: true, date: true, position: true, source: true } });
  const byKw = new Map<string, typeof ranks>();
  for (const r of ranks) (byKw.get(r.keywordId) ?? byKw.set(r.keywordId, []).get(r.keywordId)!).push(r);
  const at = (id: string, d: Date) => byKw.get(id)?.find((r) => r.date <= d) ?? null;
  const rows = kws.map((k) => {
    const end = at(k.id, p.end);
    const start = at(k.id, addDays(p.start, -1));
    const cur = end?.position ?? null;
    const was = start?.position ?? null;
    return { keyword: k.keyword, volume: k.searchVolume, position: cur, previous: was, change: cur != null && was != null ? was - cur : null, checked: ymd(end?.date), source: end?.source ?? null };
  });
  const measured = rows.filter((r) => r.checked);
  const top = (pos: (r: (typeof rows)[number]) => number | null, lim: number) => measured.filter((r) => pos(r) != null && pos(r)! <= lim).length;
  sec.kpis = [
    { label: "Keywords tracked", value: kws.length },
    { label: "In top 3", value: top((r) => r.position, 3), prev: top((r) => r.previous, 3) },
    { label: "In top 10", value: top((r) => r.position, 10), prev: top((r) => r.previous, 10) },
    { label: "Improved", value: rows.filter((r) => (r.change ?? 0) > 0).length },
    { label: "Declined", value: rows.filter((r) => (r.change ?? 0) < 0).length, invert: true },
    { label: "Average position", value: measured.some((r) => r.position != null) ? r2(measured.filter((r) => r.position != null).reduce((a, r) => a + r.position!, 0) / measured.filter((r) => r.position != null).length) : null, prev: measured.some((r) => r.previous != null) ? r2(measured.filter((r) => r.previous != null).reduce((a, r) => a + r.previous!, 0) / measured.filter((r) => r.previous != null).length) : null, unit: "pos", invert: true },
  ];
  if (measured.length < kws.length) sec.notes.push(`${kws.length - measured.length} keyword(s) have no ranking recorded by the end of the period.`);
  sec.tables = [
    { title: "Biggest ranking changes", columns: [{ key: "keyword", label: "Keyword" }, { key: "previous", label: "Before", unit: "pos" }, { key: "position", label: "Now", unit: "pos" }, { key: "change", label: "Change" }, { key: "volume", label: "Volume" }], rows: rows.filter((r) => r.change).sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!)).slice(0, 25) },
    { title: "Keyword positions", columns: [{ key: "keyword", label: "Keyword" }, { key: "position", label: "Position", unit: "pos" }, { key: "previous", label: "Before", unit: "pos" }, { key: "volume", label: "Volume" }, { key: "checked", label: "Checked" }, { key: "source", label: "Source" }], rows: rows.sort((a, b) => (a.position ?? 999) - (b.position ?? 999)).slice(0, 100), total: rows.length },
  ];
  return sec;
}

// ───────────────────────── channels (company-level) ─────────────────────────

async function aeo(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("aeo", "AI answer engines (official APIs, DataForSEO, manual entries)");
  const prompts = await db.aeoPrompt.findMany({ where: { companyId: { in: s.companyIds }, ...(s.websiteId ? { OR: [{ websiteId: s.websiteId }, { websiteId: null }] } : {}) }, select: { id: true } });
  if (!prompts.length) return { ...sec, empty: "No AEO questions tracked." };
  const res = (a: Date, b: Date) => db.aeoResult.findMany({ where: { promptId: { in: prompts.map((x) => x.id) }, error: null, answered: true, checkedAt: tRange(a, b) }, select: { platform: true, brandMentioned: true, cited: true, checkedAt: true } });
  const [cur, prev] = await Promise.all([res(p.start, p.end), res(p.prevStart, p.prevEnd)]);
  const rate = (xs: { brandMentioned: boolean }[], f: (x: (typeof cur)[number]) => boolean) => (xs.length ? (xs as typeof cur).filter(f).length / xs.length : null);
  sec.kpis = [
    { label: "Questions tracked", value: prompts.length },
    { label: "Answers analysed", value: cur.length, prev: prev.length },
    { label: "Brand mentioned", value: rate(cur, (x) => x.brandMentioned), prev: rate(prev, (x) => x.brandMentioned), unit: "pct" },
    { label: "Brand cited as a source", value: rate(cur, (x) => x.cited), prev: rate(prev, (x) => x.cited), unit: "pct" },
  ];
  const engines = [...new Set(cur.map((x) => x.platform))];
  sec.tables = [{ title: "By engine", columns: [{ key: "engine", label: "Engine" }, { key: "answers", label: "Answers" }, { key: "mentioned", label: "Mentioned", unit: "pct" }, { key: "cited", label: "Cited", unit: "pct" }], rows: engines.map((e) => { const xs = cur.filter((x) => x.platform === e); return { engine: e.replace(/_/g, " ").toLowerCase(), answers: xs.length, mentioned: rate(xs, (x) => x.brandMentioned), cited: rate(xs, (x) => x.cited) }; }) }];
  if (!cur.length) sec.notes.push("No answers were checked in this period.");
  return sec;
}

async function gbp(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("gbp", "Google Business Profile (API sync or manual profiles)");
  const profiles = await db.businessProfile.findMany({ where: { companyId: { in: s.companyIds }, isActive: true }, select: { id: true, name: true, averageRating: true, totalReviews: true, source: true, category: true } });
  if (!profiles.length) return { ...sec, empty: "No Business Profile connected or added." };
  const reviews = (a: Date, b: Date) => db.review.aggregate({ where: { profileId: { in: profiles.map((x) => x.id) }, reviewedAt: tRange(a, b) }, _count: true, _avg: { rating: true } });
  const [cur, prev] = await Promise.all([reviews(p.start, p.end), reviews(p.prevStart, p.prevEnd)]);
  sec.kpis = [
    { label: "Locations", value: profiles.length },
    { label: "New reviews", value: cur._count, prev: prev._count },
    { label: "Average rating (period)", value: r2(cur._avg.rating), prev: r2(prev._avg.rating), unit: "dec" },
    { label: "Total reviews (as reported)", value: profiles.some((x) => x.totalReviews != null) ? profiles.reduce((a, x) => a + (x.totalReviews ?? 0), 0) : null },
  ];
  sec.tables = [{ title: "Locations", columns: [{ key: "name", label: "Location" }, { key: "category", label: "Category" }, { key: "rating", label: "Rating", unit: "dec" }, { key: "reviews", label: "Reviews" }, { key: "source", label: "Source" }], rows: profiles.map((x) => ({ name: x.name, category: x.category, rating: x.averageRating, reviews: x.totalReviews, source: x.source === "API" ? "Google API" : "Manual" })) }];
  return sec;
}

async function reviews(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("reviews", "Google reviews (API sync or manual)");
  const where = { profile: { companyId: { in: s.companyIds } }, reviewedAt: tRange(p.start, p.end) };
  const answered: Prisma.ReviewWhereInput = { OR: [{ replyText: { not: null } }, { repliedAt: { not: null } }] };
  const [agg, prevCount, repliedCount, negUnanswered, byRating, replyTimes, list] = await Promise.all([
    db.review.aggregate({ where, _count: true, _avg: { rating: true } }),
    db.review.count({ where: { ...where, reviewedAt: tRange(p.prevStart, p.prevEnd) } }),
    db.review.count({ where: { AND: [where, answered] } }),
    db.review.count({ where: { AND: [where, { rating: { lte: 2 }, replyText: null, repliedAt: null }] } }),
    db.review.groupBy({ by: ["rating"], where, _count: true }),
    db.review.findMany({ where: { ...where, repliedAt: { not: null } }, select: { reviewedAt: true, repliedAt: true }, take: 10000 }),
    db.review.findMany({ where, orderBy: { reviewedAt: "desc" }, take: 50, select: { reviewerName: true, rating: true, content: true, reviewedAt: true, repliedAt: true, replyText: true, profile: { select: { name: true } } } }),
  ]);
  const count = agg._count;
  const hrs = replyTimes.map((r) => (r.repliedAt!.getTime() - r.reviewedAt.getTime()) / 3600e3).filter((h) => h >= 0);
  sec.kpis = [
    { label: "Reviews received", value: count, prev: prevCount },
    { label: "Average rating", value: count ? r2(agg._avg.rating) : null, unit: "dec" },
    { label: "Response rate", value: count ? repliedCount / count : null, unit: "pct" },
    { label: "Median response time (hours)", value: hrs.length ? Math.round(hrs.sort((a, b) => a - b)[Math.floor(hrs.length / 2)]) : null, invert: true },
    { label: "Negative (1–2★) unanswered", value: negUnanswered, invert: true },
  ];
  sec.charts = [{ title: "Rating distribution", kind: "bar", keys: [{ key: "v", label: "Reviews" }], points: [5, 4, 3, 2, 1].map((st) => ({ x: `${st}★`, v: byRating.find((r) => r.rating === st)?._count ?? 0 })) }];
  sec.tables = [{ title: "Reviews in the period", columns: [{ key: "date", label: "Date" }, { key: "location", label: "Location" }, { key: "rating", label: "Rating" }, { key: "reviewer", label: "Reviewer" }, { key: "text", label: "Review" }, { key: "replied", label: "Replied" }], rows: list.map((r) => ({ date: ymd(r.reviewedAt), location: r.profile.name, rating: r.rating, reviewer: r.reviewerName, text: r.content?.slice(0, 160) ?? null, replied: r.replyText || r.repliedAt ? "yes" : "no" })), total: count }];
  if (!count) sec.empty = "No reviews in this period.";
  return sec;
}

async function facebook(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("facebook", "Facebook Pages (Meta Graph API) & manual social accounts");
  const accounts = await db.socialAccount.findMany({ where: { companyId: { in: s.companyIds } }, select: { id: true, name: true, platform: true, source: true } });
  if (!accounts.length) return { ...sec, empty: "No social accounts." };
  const sum = (a: Date, b: Date) => db.socialMetric.groupBy({ by: ["accountId"], where: { accountId: { in: accounts.map((x) => x.id) }, date: dRange(a, b) }, _sum: { reach: true, engagement: true, newFollowers: true, videoViews: true } });
  const [cur, prev, posts] = await Promise.all([sum(p.start, p.end), sum(p.prevStart, p.prevEnd), db.socialPost.findMany({ where: { accountId: { in: accounts.map((x) => x.id) }, status: "PUBLISHED", publishedAt: tRange(p.start, p.end) }, select: { title: true, caption: true, publishedAt: true, reach: true, reactions: true, comments: true, shares: true, account: { select: { name: true } } } })]);
  const total = (xs: typeof cur, k: "reach" | "engagement" | "newFollowers" | "videoViews") => (xs.some((x) => x._sum[k] != null) ? xs.reduce((a, x) => a + (x._sum[k] ?? 0), 0) : null);
  const followersEnd = await Promise.all(accounts.map((a) => db.socialMetric.findFirst({ where: { accountId: a.id, date: { lte: p.end }, followers: { not: null } }, orderBy: { date: "desc" }, select: { followers: true } })));
  sec.kpis = [
    { label: "Reach (sum of daily)", value: total(cur, "reach"), prev: total(prev, "reach"), note: "people reached on several days count again" },
    { label: "Engagements", value: total(cur, "engagement"), prev: total(prev, "engagement") },
    { label: "New followers", value: total(cur, "newFollowers"), prev: total(prev, "newFollowers") },
    { label: "Followers (end of period)", value: followersEnd.some((f) => f) ? followersEnd.reduce((a, f) => a + (f?.followers ?? 0), 0) : null },
    { label: "Posts published", value: posts.length },
  ];
  const eng = (x: (typeof posts)[number]) => (x.reactions == null && x.comments == null && x.shares == null ? null : (x.reactions ?? 0) + (x.comments ?? 0) + (x.shares ?? 0));
  sec.tables = [
    { title: "Accounts", columns: [{ key: "account", label: "Account" }, { key: "platform", label: "Platform" }, { key: "reach", label: "Reach" }, { key: "engagement", label: "Engagements" }, { key: "newFollowers", label: "New followers" }, { key: "source", label: "Source" }], rows: accounts.map((a) => { const c = cur.find((x) => x.accountId === a.id)?._sum; return { account: a.name, platform: a.platform.toLowerCase(), reach: c?.reach ?? null, engagement: c?.engagement ?? null, newFollowers: c?.newFollowers ?? null, source: a.source === "API" ? "Meta API" : "Manual" }; }) },
    { title: "Top posts", columns: [{ key: "post", label: "Post" }, { key: "account", label: "Account" }, { key: "date", label: "Published" }, { key: "reach", label: "Reach" }, { key: "engagement", label: "Engagements" }], rows: posts.sort((a, b) => (eng(b) ?? -1) - (eng(a) ?? -1)).slice(0, 15).map((x) => ({ post: x.title ?? x.caption?.slice(0, 80) ?? "—", account: x.account.name, date: ymd(x.publishedAt), reach: x.reach, engagement: eng(x) })) },
  ];
  return sec;
}

async function ga4(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("ga4", "Google Analytics 4 (Data API sync or manual import)");
  const accts = await db.analyticsAccount.findMany({ where: { companyId: { in: s.companyIds }, isActive: true, ...(s.websiteId ? { websiteId: s.websiteId } : {}) }, select: { id: true, displayName: true, propertyId: true, source: true } });
  if (!accts.length) return { ...sec, empty: "Google Analytics isn't connected for this scope." };
  const ids = accts.map((a) => a.id);
  const sum = (a: Date, b: Date) => db.analyticsMetric.aggregate({ where: { accountId: { in: ids }, dimension: "total", date: dRange(a, b) }, _sum: { sessions: true, newUsers: true, engagedSessions: true, conversions: true } });
  const [cur, prev, daily, channels] = await Promise.all([
    sum(p.start, p.end),
    sum(p.prevStart, p.prevEnd),
    db.analyticsMetric.groupBy({ by: ["date"], where: { accountId: { in: ids }, dimension: "total", date: dRange(p.start, p.end) }, _sum: { sessions: true, conversions: true }, orderBy: { date: "asc" } }),
    db.analyticsMetric.groupBy({ by: ["dimensionValue"], where: { accountId: { in: ids }, dimension: "channel", date: dRange(p.start, p.end) }, _sum: { sessions: true, conversions: true }, orderBy: { _sum: { sessions: "desc" } }, take: 12 }),
  ]);
  const er = (x: typeof cur) => (x._sum.sessions ? (x._sum.engagedSessions ?? 0) / x._sum.sessions : null);
  sec.kpis = [
    { label: "Sessions", value: cur._sum.sessions, prev: prev._sum.sessions },
    { label: "New users", value: cur._sum.newUsers, prev: prev._sum.newUsers },
    { label: "Engagement rate", value: er(cur), prev: er(prev), unit: "pct" },
    { label: "Key events (conversions / leads)", value: cur._sum.conversions, prev: prev._sum.conversions, unit: "dec" },
  ];
  sec.notes.push("Total users aren't summed across days (people return); sessions and new users are additive.");
  const b = bucketer(p);
  const agg = new Map<string, { sessions: number; conversions: number }>();
  daily.forEach((d) => { const k = b.of(d.date); const e = agg.get(k) ?? { sessions: 0, conversions: 0 }; e.sessions += d._sum.sessions ?? 0; e.conversions += d._sum.conversions ?? 0; agg.set(k, e); });
  sec.charts = [{ title: `Traffic (per ${b.unit})`, kind: "line", keys: [{ key: "sessions", label: "Sessions" }, { key: "conversions", label: "Key events" }], points: bucketKeys(p).map((k) => ({ x: k, sessions: agg.get(k)?.sessions ?? null, conversions: agg.get(k)?.conversions ?? null })) }];
  sec.tables = [{ title: "Channels", columns: [{ key: "channel", label: "Channel" }, { key: "sessions", label: "Sessions" }, { key: "conversions", label: "Key events", unit: "dec" }], rows: channels.map((c) => ({ channel: c.dimensionValue || "(other)", sessions: c._sum.sessions, conversions: c._sum.conversions })) }];
  if (accts.some((a) => a.source === "MANUAL")) sec.notes.push("Includes manually imported Analytics data.");
  return sec;
}

async function gsc(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("gsc", "Google Search Console (API sync or manual import)");
  const accts = await db.searchConsoleAccount.findMany({ where: { companyId: { in: s.companyIds }, isActive: true, ...(s.websiteId ? { websiteId: s.websiteId } : {}) }, select: { id: true, siteUrl: true } });
  if (!accts.length) return { ...sec, empty: "Search Console isn't connected for this scope." };
  const ids = accts.map((a) => a.id);
  const totals = { query: "", page: "", country: "", device: "", appearance: "" };
  const load = (a: Date, b: Date) => db.searchPerformance.findMany({ where: { accountId: { in: ids }, ...totals, date: dRange(a, b) }, select: { date: true, clicks: true, impressions: true, position: true } });
  const [cur, prev, queries] = await Promise.all([
    load(p.start, p.end),
    load(p.prevStart, p.prevEnd),
    db.searchPerformance.groupBy({ by: ["query"], where: { accountId: { in: ids }, query: { not: "" }, date: dRange(p.start, p.end) }, _sum: { clicks: true, impressions: true }, orderBy: { _sum: { clicks: "desc" } }, take: 25 }),
  ]);
  const agg = (xs: typeof cur) => {
    const clicks = xs.reduce((a, x) => a + x.clicks, 0);
    const impr = xs.reduce((a, x) => a + x.impressions, 0);
    return { clicks: xs.length ? clicks : null, impressions: xs.length ? impr : null, ctr: impr ? clicks / impr : null, position: impr ? r2(xs.reduce((a, x) => a + x.position * x.impressions, 0) / impr) : null };
  };
  // Search Console data arrives 2–3 days late. If the period isn't complete yet, compare the same number of days of
  // the previous period instead of a full period (otherwise every report would show a false drop).
  const last = cur.reduce<Date | null>((m, x) => (!m || x.date > m ? x.date : m), null);
  let prevCmp = prev;
  if (last && last < p.end) {
    const missing = Math.round((p.end.getTime() - last.getTime()) / 864e5);
    const cut = addDays(p.prevEnd, -missing);
    prevCmp = prev.filter((x) => x.date <= cut);
    sec.notes.push(`Search Console has data up to ${ymd(last)} (Google reports with a 2–3 day delay). The comparison uses the same ${p.days - missing} day(s) of the previous period.`);
  }
  const c = agg(cur);
  const pv = agg(prevCmp);
  sec.kpis = [
    { label: "Clicks", value: c.clicks, prev: pv.clicks },
    { label: "Impressions", value: c.impressions, prev: pv.impressions },
    { label: "CTR", value: c.ctr, prev: pv.ctr, unit: "pct" },
    { label: "Average position", value: c.position, prev: pv.position, unit: "pos", invert: true, note: "impression-weighted" },
  ];
  const b = bucketer(p);
  const m = new Map<string, { clicks: number; impressions: number }>();
  cur.forEach((x) => { const k = b.of(x.date); const e = m.get(k) ?? { clicks: 0, impressions: 0 }; e.clicks += x.clicks; e.impressions += x.impressions; m.set(k, e); });
  sec.charts = [{ title: `Search performance (per ${b.unit})`, kind: "line", keys: [{ key: "clicks", label: "Clicks" }, { key: "impressions", label: "Impressions" }], points: bucketKeys(p).map((k) => ({ x: k, clicks: m.get(k)?.clicks ?? null, impressions: m.get(k)?.impressions ?? null })) }];
  sec.tables = [{ title: "Top queries", columns: [{ key: "query", label: "Query" }, { key: "clicks", label: "Clicks" }, { key: "impressions", label: "Impressions" }], rows: queries.map((q) => ({ query: q.query, clicks: q._sum.clicks, impressions: q._sum.impressions })) }];
  if (!cur.length) sec.empty = "No Search Console data for this period yet (data lags 2–3 days).";
  return sec;
}

async function ads(platform: "META" | "GOOGLE", s: RScope, p: Period): Promise<SectionData> {
  const key = platform === "META" ? "meta_ads" : "google_ads";
  const sec = section(key, platform === "META" ? "Meta Marketing API or manual import" : "Google Ads API or manual import");
  const accts = await db.adAccount.findMany({ where: { companyId: { in: s.companyIds }, platform }, select: { id: true, name: true, currency: true, source: true, company: { select: { name: true } } } });
  if (!accts.length) return { ...sec, empty: `No ${platform === "META" ? "Meta" : "Google"} ad accounts.` };
  const sum = (id: string, a: Date, b: Date) => db.adMetric.aggregate({ where: { campaign: { accountId: id }, level: "campaign", date: dRange(a, b) }, _sum: { spend: true, impressions: true, clicks: true, leads: true, conversions: true, conversionValue: true } });
  const rows = [];
  const currencies = new Map<string, { spend: number; prevSpend: number; clicks: number; prevClicks: number; leads: number | null; prevLeads: number | null; conv: number | null; prevConv: number | null }>();
  for (const a of accts) {
    const [c, pv] = await Promise.all([sum(a.id, p.start, p.end), sum(a.id, p.prevStart, p.prevEnd)]);
    const t = { spend: n(c._sum.spend) ?? 0, impressions: c._sum.impressions ?? 0, clicks: c._sum.clicks ?? 0, leads: c._sum.leads, conversions: c._sum.conversions, conversionValue: n(c._sum.conversionValue), reach: null, linkClicks: null, videoViews: null };
    const k = adKpis(t);
    rows.push({ account: a.name, company: a.company.name, currency: a.currency, spend: r2(t.spend), prevSpend: r2(n(pv._sum.spend) ?? 0), clicks: t.clicks, ctr: k.ctr, cpc: r2(k.cpc), conversions: t.conversions, costPerConversion: r2(k.costPerConversion), leads: t.leads, costPerLead: r2(k.costPerLead), roas: r2(k.roas), source: a.source === "API" ? "API" : "Manual" });
    const e = currencies.get(a.currency) ?? { spend: 0, prevSpend: 0, clicks: 0, prevClicks: 0, leads: null, prevLeads: null, conv: null, prevConv: null };
    e.spend += t.spend;
    e.prevSpend += n(pv._sum.spend) ?? 0;
    e.clicks += t.clicks;
    e.prevClicks += pv._sum.clicks ?? 0;
    if (t.leads != null) e.leads = (e.leads ?? 0) + t.leads;
    if (pv._sum.leads != null) e.prevLeads = (e.prevLeads ?? 0) + pv._sum.leads;
    if (t.conversions != null) e.conv = (e.conv ?? 0) + t.conversions;
    if (pv._sum.conversions != null) e.prevConv = (e.prevConv ?? 0) + pv._sum.conversions;
    currencies.set(a.currency, e);
  }
  // KPIs per currency — amounts in different currencies are never added together.
  for (const [cur, e] of currencies) {
    sec.kpis.push({ label: `Spend (${cur})`, value: r2(e.spend), prev: r2(e.prevSpend), unit: "money", currency: cur, invert: true });
    sec.kpis.push({ label: `Clicks (${cur} accounts)`, value: e.clicks, prev: e.prevClicks });
    if (platform === "META") sec.kpis.push({ label: `Leads (${cur} accounts)`, value: e.leads, prev: e.prevLeads });
    sec.kpis.push({ label: `Conversions (${cur} accounts)`, value: e.conv == null ? null : r2(e.conv), prev: e.prevConv == null ? null : r2(e.prevConv), unit: "dec" });
  }
  const top = await db.adMetric.groupBy({ by: ["campaignId"], where: { campaign: { accountId: { in: accts.map((a) => a.id) } }, level: "campaign", date: dRange(p.start, p.end) }, _sum: { spend: true, clicks: true, conversions: true, leads: true }, orderBy: { _sum: { spend: "desc" } }, take: 15 });
  const camps = new Map((await db.adCampaign.findMany({ where: { id: { in: top.map((t) => t.campaignId) } }, select: { id: true, name: true, account: { select: { currency: true } } } })).map((c) => [c.id, c]));
  sec.tables = [
    { title: "Accounts", columns: [{ key: "account", label: "Account" }, { key: "currency", label: "Currency" }, { key: "spend", label: "Spend", unit: "money" }, { key: "prevSpend", label: "Prev. spend", unit: "money" }, { key: "clicks", label: "Clicks" }, { key: "ctr", label: "CTR", unit: "pct" }, { key: "cpc", label: "CPC", unit: "money" }, ...(platform === "META" ? [{ key: "leads", label: "Leads" }, { key: "costPerLead", label: "CPL", unit: "money" as const }] : []), { key: "conversions", label: "Conversions", unit: "dec" }, { key: "costPerConversion", label: "Cost/conv.", unit: "money" }, { key: "roas", label: "ROAS", unit: "dec" }, { key: "source", label: "Source" }], rows },
    { title: "Top campaigns by spend", columns: [{ key: "campaign", label: "Campaign" }, { key: "currency", label: "Currency" }, { key: "spend", label: "Spend", unit: "money" }, { key: "clicks", label: "Clicks" }, { key: "results", label: platform === "META" ? "Leads" : "Conversions", unit: "dec" }], rows: top.map((t) => ({ campaign: camps.get(t.campaignId)?.name ?? "—", currency: camps.get(t.campaignId)?.account.currency ?? null, spend: r2(n(t._sum.spend)), clicks: t._sum.clicks, results: platform === "META" ? t._sum.leads : t._sum.conversions })) },
  ];
  return sec;
}

async function competitors(s: RScope, p: Period): Promise<SectionData> {
  const sec = section("competitors", "Competitor research (DataForSEO estimates, manual entries, public ad libraries)");
  const comps = await db.competitor.findMany({ where: { companyId: { in: s.companyIds }, isActive: true }, select: { id: true, name: true, domain: true, companyId: true } });
  if (!comps.length) return { ...sec, empty: "No competitors added." };
  const sites = await db.website.findMany({ where: { companyId: { in: s.companyIds }, isActive: true, ...(s.websiteId ? { id: s.websiteId } : {}) }, select: { url: true, name: true, companyId: true } });
  const domains = [...sites.map((x) => hostOf(x.url)), ...comps.map((c) => c.domain)];
  const snaps = await db.domainSnapshot.findMany({ where: { companyId: { in: s.companyIds }, domain: { in: domains }, date: { lte: p.end } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
  const latest = (d: string) => snaps.find((x) => x.domain === d) ?? null;
  const ads = await db.competitorAd.groupBy({ by: ["competitorId"], where: { competitorId: { in: comps.map((c) => c.id) }, OR: [{ isActive: true }, { endedAt: { gte: p.start } }] }, _count: true });
  const row = (name: string, domain: string, kind: string, id?: string) => {
    const x = latest(domain);
    return { site: name, domain, kind, keywords: x?.organicKeywords ?? null, traffic: x?.organicTraffic == null ? null : Math.round(x.organicTraffic), refDomains: x?.referringDomains ?? null, authority: x?.domainRank ?? null, asOf: ymd(x?.date), source: x ? `${x.provider}` : null, ads: id ? (ads.find((a) => a.competitorId === id)?._count ?? 0) : null };
  };
  sec.tables = [{ title: "Side by side (latest snapshot up to period end)", columns: [{ key: "site", label: "Site" }, { key: "kind", label: "" }, { key: "keywords", label: "Org. keywords" }, { key: "traffic", label: "Est. traffic*" }, { key: "refDomains", label: "Ref. domains" }, { key: "authority", label: "Authority" }, { key: "ads", label: "Ads running" }, { key: "asOf", label: "As of" }, { key: "source", label: "Source" }], rows: [...sites.map((x) => row(x.name, hostOf(x.url), "you")), ...comps.map((c) => row(c.name, c.domain, "competitor", c.id))], note: "*Estimated traffic is a third-party provider estimate, not measured visits." }];
  // Keyword gap from stored ranked-keyword lists (first company's main site).
  const c0 = s.companyIds[0];
  const own = sites.find((x) => x.companyId === c0);
  if (own && s.companyIds.length === 1) {
    const location = await researchLocation(c0);
    const sets = await db.domainKeyword.findMany({ where: { companyId: c0, location, domain: { in: [hostOf(own.url), ...comps.map((c) => c.domain)] } } });
    if (sets.length) {
      const gap = keywordGap(sets.filter((x) => x.domain === hostOf(own.url)), Object.fromEntries(comps.map((c) => [c.domain, sets.filter((x) => x.domain === c.domain)])));
      sec.kpis = [
        { label: "Keywords competitors rank for and you don't", value: gap.filter((g) => g.type === "missing").length, invert: true },
        { label: "Keywords where you trail", value: gap.filter((g) => g.type === "weak").length, invert: true },
        { label: "Keywords where you lead", value: gap.filter((g) => g.type === "strong" || g.type === "unique").length },
      ];
      sec.tables.push({ title: "Top keyword gaps", columns: [{ key: "keyword", label: "Keyword" }, { key: "best", label: "Best competitor pos.", unit: "pos" }, { key: "by", label: "Competitor" }, { key: "volume", label: "Volume" }], rows: gap.filter((g) => g.type === "missing").slice(0, 15).map((g) => ({ keyword: g.keyword, best: g.best, by: g.bestDomain, volume: g.searchVolume })) });
    }
  }
  return sec;
}

const BUILDERS: Record<SectionKey, (s: RScope, p: Period) => Promise<SectionData>> = {
  work, productivity, onpage, backlinks, guest_posts: guestPosts, citations, keywords, aeo, gbp, reviews, facebook, ga4, gsc,
  meta_ads: (s, p) => ads("META", s, p),
  google_ads: (s, p) => ads("GOOGLE", s, p),
  competitors,
};

export async function buildSection(key: SectionKey, s: RScope, p: Period): Promise<SectionData> {
  try {
    return await BUILDERS[key](s, p);
  } catch (e) {
    console.error(`[reports] section ${key} failed`, e);
    return unavailable(key, "This section couldn't be built — try again later.");
  }
}
