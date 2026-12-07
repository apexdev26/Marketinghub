import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope, type Scope } from "@/lib/auth/scope";
import { ApiError, badRequest, forbidden, notFound } from "@/lib/errors";

const MAX_CONCURRENT_AUDITS = Number(process.env.MAX_CONCURRENT_AUDITS ?? 3);
import { safeFetch } from "@/lib/net/safe-fetch";
import { audit } from "@/lib/services/audit";
import { analyzeHtml, recommend } from "./analyzer";
import { RESOURCES } from "./defs";
import { assertCanEdit, getRecord, scopeWhere, domainOf } from "./records";
import { runPageSpeed } from "@/lib/integrations/pagespeed";
import { keywordMetrics, keywordSuggestions, serpRank } from "@/lib/integrations/dataforseo";
import { startAudit } from "./crawler";
import { todayKey } from "@/lib/utils";

const REC_TO_CHECKLIST: Record<string, string> = { title: "title", meta: "meta", h1: "h1", h2: "headings", "url-len": "url", alt: "alt", internal: "internal", schema: "schema", canonical: "canonical", indexable: "indexable", viewport: "mobile", content: "content" };

// ───────────── On-page ─────────────

/** Load a record and make sure the user may modify it (members: own or unassigned only). */
async function editable(user: SessionUser, key: keyof typeof RESOURCES, id: string) {
  const row = await getRecord(user, RESOURCES[key], id);
  assertCanEdit(await getScope(user), RESOURCES[key], row);
  return row;
}

export async function analyzePage(user: SessionUser, id: string) {
  const page = await editable(user, "pages", id);
  let r;
  try {
    r = await safeFetch(page.url, { timeoutMs: 20000 });
  } catch (e) {
    throw badRequest(`Could not fetch ${page.url}: ${(e as Error).message}`);
  }
  const a = analyzeHtml(r.body, { url: page.url, finalUrl: r.url, statusCode: r.status, redirects: r.redirects, loadMs: r.ms, headers: r.headers });
  const recs = recommend(a, page.targetKeyword);
  const autoChecks: Record<string, boolean> = {};
  for (const rec of recs) {
    const ck = REC_TO_CHECKLIST[rec.key];
    if (ck) autoChecks[ck] = (autoChecks[ck] ?? true) && rec.severity === "ok";
  }
  // Store a compact snapshot (link lists trimmed) — this is live, measured data.
  const snapshot = {
    ...a,
    internalLinks: a.internalLinks.slice(0, 200),
    externalLinks: a.externalLinks.slice(0, 200),
    internalLinkCount: a.internalLinks.length,
    externalLinkCount: a.externalLinks.length,
    imagesMissingAlt: a.imagesMissingAlt.slice(0, 50),
    imagesMissingAltCount: a.imagesMissingAlt.length,
    recommendations: recs,
    autoChecks,
    source: "LIVE_FETCH",
  };
  await db.seoPage.update({
    where: { id },
    data: {
      analysis: JSON.parse(JSON.stringify(snapshot)),
      analyzedAt: new Date(),
      lastCheckedAt: new Date(),
      schemaTypes: a.schemaTypes.filter((s) => !s.startsWith("(")),
      // Fill empty inventory fields from the live page; never overwrite planned/optimised values.
      ...(page.title ? {} : { title: a.title }),
      ...(page.metaDescription ? {} : { metaDescription: a.metaDescription }),
      ...(page.h1 ? {} : { h1: a.h1[0] ?? null }),
      ...(page.canonicalUrl ? {} : { canonicalUrl: a.canonical }),
    },
  });
  return snapshot;
}

export async function pageSpeedForPage(user: SessionUser, id: string, strategy: "mobile" | "desktop") {
  const page = await editable(user, "pages", id);
  const result = await runPageSpeed(page.url, strategy);
  const prev = (page.pageSpeed as Record<string, unknown> | null) ?? {};
  await db.seoPage.update({ where: { id }, data: { pageSpeed: JSON.parse(JSON.stringify({ ...prev, [strategy]: result })), pageSpeedAt: new Date() } });
  return result;
}

export async function setChecklist(user: SessionUser, pageId: string, items: { key: string; done?: boolean; note?: string | null }[]) {
  const page = await getRecord(user, RESOURCES.pages, pageId);
  const scope = await getScope(user);
  if (scope.role === "MEMBER" && page.assigneeId && page.assigneeId !== user.id) throw forbidden("This page is assigned to someone else");
  for (const it of items) {
    await db.seoChecklistItem.updateMany({ where: { pageId, key: it.key }, data: { ...(it.done !== undefined ? { done: it.done } : {}), ...(it.note !== undefined ? { note: it.note } : {}) } });
  }
  const all = await db.seoChecklistItem.findMany({ where: { pageId }, orderBy: { sort: "asc" } });
  const done = all.filter((c) => c.done).length;
  // Starting the checklist moves the page into progress.
  if (done > 0 && page.status === "NOT_STARTED") await db.seoPage.update({ where: { id: pageId }, data: { status: "IN_PROGRESS" } });
  await audit({ userId: user.id, action: "seoPage.checklist", entityType: "seoPage", entityId: pageId, companyId: page.companyId, summary: `Checklist ${done}/${all.length} on ${page.url}`, after: items });
  return all;
}

/** Create inventory pages from the 2xx HTML pages of a completed audit. */
export async function importPagesFromAudit(user: SessionUser, auditId: string) {
  const a = await db.seoAudit.findUnique({ where: { id: auditId }, include: { website: true, pages: true } });
  if (!a) throw notFound("Audit");
  const scope = await getScope(user);
  assertCompany(scope, a.website.companyId);
  const existing = new Set((await db.seoPage.findMany({ where: { websiteId: a.websiteId }, select: { url: true } })).map((p) => p.url));
  const { PAGE_CHECKLIST } = await import("./defs");
  let created = 0;
  for (const p of a.pages) {
    if (!p.statusCode || p.statusCode >= 300 || p.noindex || existing.has(p.url) || p.h1Count == null) continue;
    await db.seoPage.create({
      data: {
        companyId: a.website.companyId,
        websiteId: a.websiteId,
        url: p.url,
        title: p.title,
        metaDescription: p.metaDescription,
        canonicalUrl: p.canonical,
        pageType: new URL(p.url).pathname === "/" ? "Home" : null,
        checklist: { create: PAGE_CHECKLIST.map((c, i) => ({ key: c.key, label: c.label, sort: i })) },
      },
    });
    created++;
  }
  await audit({ userId: user.id, action: "seoPage.import", entityType: "seoPage", companyId: a.website.companyId, summary: `Added ${created} pages to the inventory from audit of ${a.website.url}` });
  return { created };
}

// ───────────── Keywords ─────────────

async function scopedKeywords(user: SessionUser, ids: string[]) {
  const scope = await getScope(user);
  const rows = await db.keyword.findMany({
    where: { AND: [{ id: { in: ids.slice(0, 500) } }, scopeWhere(RESOURCES.keywords, scope) as Prisma.KeywordWhereInput] },
    include: { website: { select: { url: true } }, company: { select: { website: true, targetCountry: true } } },
  });
  if (!rows.length) throw notFound("Keywords");
  for (const r of rows) assertCanEdit(scope, RESOURCES.keywords, r);
  return { rows, scope };
}

/**
 * Single source of truth: current = latest dated entry, previous = the one before it,
 * best = lowest position ever recorded. Recomputed after every write, so same-day corrections
 * and back-dated entries are always reflected correctly.
 */
async function recomputeRank(keywordId: string) {
  const hist = await db.keywordRanking.findMany({ where: { keywordId }, orderBy: { date: "desc" }, select: { position: true, url: true, source: true, date: true } });
  const [latest, prev] = hist;
  const positions = hist.map((h) => h.position).filter((p): p is number => p != null);
  return db.keyword.update({
    where: { id: keywordId },
    data: {
      currentPosition: latest?.position ?? null,
      previousPosition: prev?.position ?? null,
      bestPosition: positions.length ? Math.min(...positions) : null,
      rankedUrl: latest?.url ?? null,
      rankSource: latest?.source ?? null,
      rankCheckedAt: latest ? new Date() : null,
    },
  });
}

export async function recordManualRank(user: SessionUser, keywordId: string, input: { position: number | null; url?: string | null; date?: Date | null }) {
  const k = await editable(user, "keywords", keywordId);
  const date = input.date ?? todayKey();
  if (date > todayKey()) throw badRequest("Ranking date can't be in the future");
  await db.keywordRanking.upsert({
    where: { keywordId_date: { keywordId, date } },
    create: { keywordId, date, position: input.position, url: input.url ?? null, source: "MANUAL", provider: user.fullName },
    update: { position: input.position, url: input.url ?? null, source: "MANUAL", provider: user.fullName },
  });
  const updated = await recomputeRank(keywordId);
  if (updated.currentPosition != null && updated.currentPosition <= 100 && ["APPROVED", "ASSIGNED", "IN_PROGRESS"].includes(k.status)) {
    await db.keyword.update({ where: { id: keywordId }, data: { status: "RANKING" } });
  }
  await audit({ userId: user.id, action: "keyword.rank", entityType: "keyword", entityId: keywordId, companyId: k.companyId, summary: `Recorded rank ${input.position ?? "not ranking"} for "${k.keyword}" (manual)` });
}

export async function rankHistory(user: SessionUser, keywordId: string) {
  await getRecord(user, RESOURCES.keywords, keywordId);
  return db.keywordRanking.findMany({ where: { keywordId }, orderBy: { date: "asc" }, take: 365 });
}

export async function enrichKeywords(user: SessionUser, ids: string[]) {
  const { rows } = await scopedKeywords(user, ids);
  // Group by location+language — one provider call per group
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const g = `${r.location || r.company.targetCountry || ""}|${r.language}`;
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  let updated = 0;
  for (const [g, list] of groups) {
    const [location, language] = g.split("|");
    const metrics = await keywordMetrics(list.map((k) => k.keyword), location, language);
    const byKw = new Map(metrics.map((m) => [m.keyword.toLowerCase(), m]));
    for (const k of list) {
      const m = byKw.get(k.keyword.toLowerCase());
      if (!m) continue;
      await db.keyword.update({
        where: { id: k.id },
        data: { searchVolume: m.searchVolume, cpc: m.cpc, competition: m.competition, difficulty: m.difficulty, source: "API", metricsProvider: "DataForSEO", metricsUpdatedAt: new Date() },
      });
      updated++;
    }
  }
  await audit({ userId: user.id, action: "keyword.enrich", entityType: "keyword", companyId: rows[0].companyId, summary: `Updated metrics for ${updated} keywords from DataForSEO` });
  return { updated, requested: rows.length };
}

export async function checkRanks(user: SessionUser, ids: string[]) {
  const { rows } = await scopedKeywords(user, ids.slice(0, 100));
  return runRankChecks(rows, user.id);
}

type RankRow = Awaited<ReturnType<typeof scopedKeywords>>["rows"][number];

/** Live SERP checks (DataForSEO) for keyword rows; used by the UI and the weekly job. */
export async function runRankChecks(rows: RankRow[], notifyUserId?: string) {
  const date = todayKey();
  let checked = 0;
  const results: { id: string; keyword: string; position: number | null }[] = [];
  const competitorsOf = new Map<string, { id: string; domain: string; websiteId: string | null }[]>();
  for (const k of rows) {
    const domainSrc = k.website?.url ?? k.company.website;
    if (!domainSrc) continue;
    // Competitors of this company (for this website, or company-wide ones) — their positions come from the same SERP.
    if (!competitorsOf.has(k.companyId)) competitorsOf.set(k.companyId, await db.competitor.findMany({ where: { companyId: k.companyId, isActive: true }, select: { id: true, domain: true, websiteId: true } }));
    const comps = competitorsOf.get(k.companyId)!.filter((c) => !c.websiteId || !k.websiteId || c.websiteId === k.websiteId);
    const r = await serpRank(k.keyword, domainOf(domainSrc), k.location || k.company.targetCountry || "", k.language, comps.map((c) => c.domain));
    await db.keywordRanking.upsert({
      where: { keywordId_date: { keywordId: k.id, date } },
      create: { keywordId: k.id, date, position: r.position, url: r.url, source: "API", provider: "DataForSEO" },
      update: { position: r.position, url: r.url, source: "API", provider: "DataForSEO" },
    });
    for (const c of comps) {
      const cr = r.competitors[c.domain];
      await db.competitorRank.upsert({
        where: { competitorId_keywordId_date: { competitorId: c.id, keywordId: k.id, date } },
        create: { competitorId: c.id, keywordId: k.id, date, position: cr?.position ?? null, url: cr?.url ?? null, source: "API", provider: "DataForSEO" },
        update: { position: cr?.position ?? null, url: cr?.url ?? null, source: "API", provider: "DataForSEO" },
      });
    }
    await recomputeRank(k.id);
    results.push({ id: k.id, keyword: k.keyword, position: r.position });
    checked++;
  }
  // Alert on big movements (±5 positions or entering/leaving top 100)
  const moved = results.filter((r) => {
    const prev = rows.find((k) => k.id === r.id)!.currentPosition;
    return (prev == null) !== (r.position == null) || (prev != null && r.position != null && Math.abs(prev - r.position) >= 5);
  });
  // One notification per company, listing only that company's keywords, sent only to people in that company.
  const byCompany = new Map<string, typeof moved>();
  for (const m of moved) {
    const cid = rows.find((k) => k.id === m.id)!.companyId;
    byCompany.set(cid, [...(byCompany.get(cid) ?? []), m]);
  }
  for (const [companyId, list] of byCompany) {
    const c = await db.company.findUnique({ where: { id: companyId }, select: { managerId: true } });
    const candidates = [...new Set([notifyUserId, c?.managerId].filter((x): x is string => !!x))];
    const allowed = await db.user.findMany({ where: { id: { in: candidates }, isActive: true, OR: [{ role: "SUPER_ADMIN" }, { companyMemberships: { some: { companyId } } }, { managedCompanies: { some: { id: companyId } } }] }, select: { id: true } });
    if (!allowed.length) continue;
    await db.notification.createMany({ data: allowed.map((u) => ({ userId: u.id, companyId, type: "RANKING_CHANGE" as const, title: `${list.length} keyword ranking change(s)`, body: list.slice(0, 5).map((m) => `${m.keyword}: ${m.position ?? "not in top 100"}`).join(" · "), link: `/seo/keywords?companyId=${companyId}&sort=currentPosition&dir=asc` })) });
  }
  return { checked, results };
}

export async function suggestKeywords(user: SessionUser, companyId: string, seed: string, location?: string) {
  const scope = await getScope(user);
  assertCompany(scope, companyId);
  const c = await db.company.findUnique({ where: { id: companyId }, select: { targetCountry: true } });
  return keywordSuggestions(seed, location || c?.targetCountry || "", "en", 50);
}

// ───────────── Audits ─────────────

export async function startWebsiteAudit(user: SessionUser | null, websiteId: string, opts: { maxPages?: number; scheduled?: boolean } = {}) {
  const w = await db.website.findUnique({ where: { id: websiteId } });
  if (!w) throw notFound("Website");
  if (user) assertCompany(await getScope(user), w.companyId);
  const running = await db.seoAudit.findFirst({ where: { websiteId, status: { in: ["QUEUED", "RUNNING"] }, startedAt: { gt: new Date(Date.now() - 2 * 3600e3) } } });
  if (running) throw badRequest("An audit is already running for this website");
  // Global concurrency cap protects the server and the sites we crawl.
  const active = await db.seoAudit.count({ where: { status: "RUNNING", startedAt: { gt: new Date(Date.now() - 2 * 3600e3) } } });
  if (active >= MAX_CONCURRENT_AUDITS) throw new ApiError(429, `${active} audits are already running. Please try again in a few minutes.`);
  // Team members can run quick audits (≤100 pages); larger crawls need a manager.
  const cap = user?.role === "MEMBER" ? 100 : 500;
  const a = await db.seoAudit.create({ data: { websiteId, maxPages: Math.min(cap, Math.max(1, opts.maxPages ?? w.maxAuditPages)), triggeredById: user?.id ?? null, scheduled: !!opts.scheduled } });
  if (user) await audit({ userId: user.id, action: "seoAudit.start", entityType: "seoAudit", entityId: a.id, companyId: w.companyId, summary: `Started SEO audit of ${w.url}` });
  startAudit(a.id);
  return a;
}

export async function setAuditSchedule(user: SessionUser, websiteId: string, frequency: "NONE" | "WEEKLY" | "MONTHLY", maxPages?: number) {
  const w = await db.website.findUnique({ where: { id: websiteId } });
  if (!w) throw notFound("Website");
  assertManages(await getScope(user), w.companyId);
  const next = frequency === "NONE" ? null : new Date(Date.now() + (frequency === "WEEKLY" ? 7 : 30) * 864e5);
  await db.website.update({ where: { id: websiteId }, data: { auditFrequency: frequency, nextAuditAt: next, ...(maxPages ? { maxAuditPages: Math.min(500, Math.max(1, maxPages)) } : {}) } });
  await audit({ userId: user.id, action: "website.auditSchedule", entityType: "Website", entityId: websiteId, companyId: w.companyId, summary: `Audit schedule for ${w.url}: ${frequency}`, before: { frequency: w.auditFrequency }, after: { frequency, maxPages } });
}

export function auditWebsiteWhere(scope: Scope, companyId?: string): Prisma.WebsiteWhereInput {
  return { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] };
}

export async function getAudit(user: SessionUser, id: string) {
  const a = await db.seoAudit.findUnique({ where: { id }, include: { website: { select: { id: true, name: true, url: true, companyId: true, company: { select: { name: true } } } } } });
  if (!a) throw notFound("Audit");
  assertCompany(await getScope(user), a.website.companyId);
  return a;
}

/** Compare two audits of the same website: issue counts per type, new and fixed issue URLs. */
export async function compareAudits(user: SessionUser, aId: string, bId: string) {
  const [a, b] = await Promise.all([getAudit(user, aId), getAudit(user, bId)]);
  if (a.websiteId !== b.websiteId) throw badRequest("Audits must be for the same website");
  const [older, newer] = a.startedAt < b.startedAt ? [a, b] : [b, a];
  const [oi, ni] = await Promise.all([
    db.seoAuditIssue.findMany({ where: { auditId: older.id }, select: { type: true, url: true, severity: true } }),
    db.seoAuditIssue.findMany({ where: { auditId: newer.id }, select: { type: true, url: true, severity: true } }),
  ]);
  const k = (i: { type: string; url: string }) => `${i.type}|${i.url}`;
  const oset = new Set(oi.map(k));
  const nset = new Set(ni.map(k));
  const types = [...new Set([...oi, ...ni].map((i) => i.type))];
  return {
    older: { id: older.id, startedAt: older.startedAt, score: older.score, pages: older.pagesCrawled },
    newer: { id: newer.id, startedAt: newer.startedAt, score: newer.score, pages: newer.pagesCrawled },
    byType: types.map((t) => ({ type: t, before: oi.filter((i) => i.type === t).length, after: ni.filter((i) => i.type === t).length })).sort((x, y) => y.after - x.after),
    newIssues: ni.filter((i) => !oset.has(k(i))).slice(0, 300),
    fixedIssues: oi.filter((i) => !nset.has(k(i))).slice(0, 300),
  };
}

// ───────────── Overview ─────────────

export async function seoOverview(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  if (companyId) assertCompany(scope, companyId);
  const w = (key: keyof typeof RESOURCES) => ({ AND: [scopeWhere(RESOURCES[key], scope), companyId ? { companyId } : {}] });
  const since30 = new Date(Date.now() - 30 * 864e5);
  const [backlinks, backlinks30, lost, guestPosts, guestCost, citationsLive, citationsTotal, keywords, top10, top3, pagesDone, pagesTotal, latestAudits, refDomains, anchors] = await Promise.all([
    db.backlink.groupBy({ by: ["status"], where: w("backlinks") as Prisma.BacklinkWhereInput, _count: true }),
    db.backlink.count({ where: { AND: [w("backlinks") as Prisma.BacklinkWhereInput, { status: { in: ["PUBLISHED", "VERIFIED"] }, publishedAt: { gte: since30 } }] } }),
    db.backlink.count({ where: { AND: [w("backlinks") as Prisma.BacklinkWhereInput, { status: "LOST" }] } }),
    db.guestPost.groupBy({ by: ["status"], where: w("guest-posts") as Prisma.GuestPostWhereInput, _count: true }),
    db.guestPost.aggregate({ where: { AND: [w("guest-posts") as Prisma.GuestPostWhereInput, { status: { in: ["PUBLISHED", "VERIFIED"] } }] }, _sum: { cost: true } }),
    db.citation.count({ where: { AND: [w("citations") as Prisma.CitationWhereInput, { status: "LIVE" }] } }),
    db.citation.count({ where: w("citations") as Prisma.CitationWhereInput }),
    db.keyword.count({ where: w("keywords") as Prisma.KeywordWhereInput }),
    db.keyword.count({ where: { AND: [w("keywords") as Prisma.KeywordWhereInput, { currentPosition: { lte: 10 } }] } }),
    db.keyword.count({ where: { AND: [w("keywords") as Prisma.KeywordWhereInput, { currentPosition: { lte: 3 } }] } }),
    db.seoPage.count({ where: { AND: [w("pages") as Prisma.SeoPageWhereInput, { status: "COMPLETED" }] } }),
    db.seoPage.count({ where: w("pages") as Prisma.SeoPageWhereInput }),
    db.seoAudit.findMany({
      where: { website: auditWebsiteWhere(scope, companyId), status: "COMPLETED" },
      orderBy: { startedAt: "desc" },
      distinct: ["websiteId"],
      take: 8,
      include: { website: { select: { name: true, url: true, company: { select: { name: true } } } } },
    }),
    db.backlink.groupBy({ by: ["refDomain"], where: { AND: [w("backlinks") as Prisma.BacklinkWhereInput, { status: { in: ["PUBLISHED", "VERIFIED"] } }] }, _count: true, orderBy: { _count: { refDomain: "desc" } }, take: 10 }),
    db.backlink.groupBy({ by: ["anchorText"], where: { AND: [w("backlinks") as Prisma.BacklinkWhereInput, { status: { in: ["PUBLISHED", "VERIFIED"] }, anchorText: { not: null } }] }, _count: true, orderBy: { _count: { anchorText: "desc" } }, take: 8 }),
  ]);
  const sum = (rows: { _count: number }[], statuses?: string[]) => rows.filter((r) => !statuses || statuses.includes((r as unknown as { status: string }).status)).reduce((a, r) => a + r._count, 0);
  return {
    backlinks: { total: sum(backlinks), live: sum(backlinks, ["PUBLISHED", "VERIFIED"]), verified: sum(backlinks, ["VERIFIED"]), inProgress: sum(backlinks, ["OUTREACH_PENDING", "OUTREACH_SENT", "NEGOTIATION", "CONTENT_SUBMITTED"]), last30: backlinks30, lost, byStatus: Object.fromEntries(backlinks.map((b) => [b.status, b._count])) },
    guestPosts: { total: sum(guestPosts), published: sum(guestPosts, ["PUBLISHED", "VERIFIED"]), cost: Number(guestCost._sum.cost ?? 0) },
    citations: { live: citationsLive, total: citationsTotal },
    keywords: { total: keywords, top10, top3 },
    pages: { done: pagesDone, total: pagesTotal },
    latestAudits,
    refDomains: refDomains.map((r) => ({ domain: r.refDomain, links: r._count })),
    anchors: anchors.map((a) => ({ anchor: a.anchorText ?? "", links: a._count })),
  };
}

/** Guest posting: client-wise publication report. */
export async function guestPostReport(user: SessionUser, opts: { companyId?: string; from?: Date; to?: Date } = {}) {
  const { companyId, from, to } = opts;
  const scope = await getScope(user);
  if (companyId) assertCompany(scope, companyId);
  const rows = await db.guestPost.findMany({
    where: { AND: [scopeWhere(RESOURCES["guest-posts"], scope) as Prisma.GuestPostWhereInput, companyId ? { companyId } : {}, { status: { in: ["PUBLISHED", "VERIFIED", "LOST"] } }, from || to ? { publishedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}] },
    include: { company: { select: { id: true, name: true } }, site: { select: { authority: true } } },
  });
  // "Published" = currently live (PUBLISHED + VERIFIED), matching the SEO overview. Lost posts are counted separately;
  // spend covers live posts only (same definition as the overview's guest-post spend).
  const by = new Map<string, { company: string; published: number; verified: number; lost: number; cost: number; authSum: number; authN: number }>();
  for (const r of rows) {
    const e = by.get(r.companyId) ?? { company: r.company.name, published: 0, verified: 0, lost: 0, cost: 0, authSum: 0, authN: 0 };
    if (r.status === "LOST") {
      e.lost++;
      by.set(r.companyId, e);
      continue;
    }
    e.published++;
    if (r.status === "VERIFIED") e.verified++;
    e.cost += Number(r.cost ?? 0);
    if (r.site.authority != null) {
      e.authSum += r.site.authority;
      e.authN++;
    }
    by.set(r.companyId, e);
  }
  return [...by.entries()].map(([companyId, e]) => ({ companyId, company: e.company, published: e.published, verified: e.verified, lost: e.lost, cost: e.cost, avgAuthority: e.authN ? Math.round(e.authSum / e.authN) : null })).sort((a, b) => b.published - a.published);
}
