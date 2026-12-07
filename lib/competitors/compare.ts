import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { ownDomains } from "./competitors";
import { gapCounts, keywordGap, type GapType } from "./gap-core";
import { latestSnapshots, researchLocation } from "./research";

/** Our site + the competitors compared with it (company-wide competitors are compared with every site). */
export async function comparisonSet(companyId: string, websiteId?: string | null) {
  const own = await ownDomains(companyId);
  const you = (websiteId && own.find((o) => o.websiteId === websiteId)) || own[0] || null;
  const competitors = await db.competitor.findMany({ where: { companyId, isActive: true, ...(you?.websiteId ? { OR: [{ websiteId: null }, { websiteId: you.websiteId }] } : {}) }, orderBy: { name: "asc" } });
  return { own, you, competitors };
}

export async function competitorDashboard(user: SessionUser, companyId: string, websiteId?: string | null) {
  assertCompany(await getScope(user), companyId);
  const { own, you, competitors } = await comparisonSet(companyId, websiteId);
  const location = await researchLocation(companyId);
  const domains = [...(you ? [you.domain] : []), ...competitors.map((c) => c.domain)];
  const [snaps, kwAgg, kwTop10, scans, adCounts, history] = await Promise.all([
    latestSnapshots(companyId, domains),
    db.domainKeyword.groupBy({ by: ["domain"], where: { companyId, location, domain: { in: domains } }, _count: true, _sum: { etv: true }, _max: { capturedAt: true } }),
    db.domainKeyword.groupBy({ by: ["domain"], where: { companyId, location, domain: { in: domains }, position: { lte: 10 } }, _count: true }),
    db.siteScan.findMany({ where: { companyId, domain: { in: domains }, status: "COMPLETED" }, orderBy: { startedAt: "desc" }, distinct: ["domain"], select: { domain: true, startedAt: true, pagesAnalyzed: true, sitemapUrls: true, data: true } }),
    db.competitorAd.groupBy({ by: ["competitorId", "isActive", "platform"], where: { competitorId: { in: competitors.map((c) => c.id) } }, _count: true }),
    db.domainSnapshot.findMany({ where: { companyId, domain: { in: domains } }, orderBy: { date: "asc" }, select: { domain: true, date: true, organicTraffic: true, referringDomains: true, organicKeywords: true, provider: true } }),
  ]);
  const kw = new Map(kwAgg.map((k) => [k.domain, { count: k._count, etv: k._sum.etv, at: k._max.capturedAt }]));
  const top10 = new Map(kwTop10.map((k) => [k.domain, k._count]));
  const scanBy = new Map(scans.map((s) => [s.domain, s]));
  const row = (domain: string, name: string, kind: "you" | "competitor", id?: string) => {
    const s = snaps.get(domain) ?? null;
    const scan = scanBy.get(domain);
    const sd = (scan?.data ?? null) as { content?: { urls?: number; perMonth?: { count: number }[] }; avgWordCount?: number | null; sitemap?: { updated90d?: number } } | null;
    const ads = adCounts.filter((a) => a.competitorId === id);
    return {
      id: id ?? null,
      kind,
      name,
      domain,
      snapshot: s && { date: s.date, provider: s.provider, source: s.source, organicKeywords: s.organicKeywords, organicTop10: s.organicTop10, organicTraffic: s.organicTraffic, organicTrafficValue: s.organicTrafficValue, backlinks: s.backlinks, referringDomains: s.referringDomains, domainRank: s.domainRank, rankScale: s.rankScale },
      keywords: kw.get(domain) ? { count: kw.get(domain)!.count, top10: top10.get(domain) ?? 0, etv: kw.get(domain)!.etv, at: kw.get(domain)!.at } : null,
      scan: scan ? { at: scan.startedAt, pages: scan.sitemapUrls, contentUrls: sd?.content?.urls ?? null, posts12m: sd?.content?.perMonth?.reduce((a, m) => a + m.count, 0) ?? null, updated90d: sd?.sitemap?.updated90d ?? null, avgWordCount: sd?.avgWordCount ?? null } : null,
      ads: kind === "competitor" ? { active: ads.filter((a) => a.isActive).reduce((x, a) => x + a._count, 0), total: ads.reduce((x, a) => x + a._count, 0), meta: ads.filter((a) => a.platform === "META").reduce((x, a) => x + a._count, 0), google: ads.filter((a) => a.platform === "GOOGLE").reduce((x, a) => x + a._count, 0) } : null,
    };
  };
  const rows = [...(you ? [row(you.domain, you.name, "you")] : []), ...competitors.map((c) => row(c.domain, c.name, "competitor", c.id))];
  return { own, you, location, rows, history, rankings: await rankingAnalysis(companyId, you?.websiteId ?? null, competitors) };
}

/**
 * Ranking analysis on the keywords the team tracks (Keywords module): our latest position vs each competitor's latest
 * position captured from the same SERP checks. Only keywords checked via the API have competitor positions.
 */
async function rankingAnalysis(companyId: string, websiteId: string | null, competitors: { id: string; name: string; domain: string }[]) {
  const keywords = await db.keyword.findMany({ where: { companyId, ...(websiteId ? { OR: [{ websiteId }, { websiteId: null }] } : {}) }, select: { id: true, keyword: true, currentPosition: true, searchVolume: true, rankCheckedAt: true }, orderBy: [{ searchVolume: { sort: "desc", nulls: "last" } }], take: 500 });
  if (!keywords.length || !competitors.length) return { keywords: [], summary: [], checked: 0 };
  const ranks = await db.competitorRank.findMany({ where: { competitorId: { in: competitors.map((c) => c.id) }, keywordId: { in: keywords.map((k) => k.id) } }, orderBy: { date: "desc" } });
  const latest = new Map<string, (typeof ranks)[number]>();
  for (const r of ranks) if (!latest.has(`${r.competitorId}|${r.keywordId}`)) latest.set(`${r.competitorId}|${r.keywordId}`, r);
  const checkedIds = new Set(ranks.map((r) => r.keywordId));
  const rows = keywords
    .filter((k) => checkedIds.has(k.id))
    .map((k) => ({
      id: k.id,
      keyword: k.keyword,
      searchVolume: k.searchVolume,
      you: k.currentPosition,
      competitors: Object.fromEntries(competitors.map((c) => [c.id, latest.get(`${c.id}|${k.id}`)?.position ?? null])),
      date: latest.get(`${competitors[0].id}|${k.id}`)?.date ?? null,
    }));
  const stat = (pos: (number | null)[]) => {
    const ranked = pos.filter((p): p is number => p != null);
    return { ranked: ranked.length, top3: ranked.filter((p) => p <= 3).length, top10: ranked.filter((p) => p <= 10).length, avg: ranked.length ? Math.round((ranked.reduce((a, b) => a + b, 0) / ranked.length) * 10) / 10 : null };
  };
  const summary = [
    { id: null as string | null, name: "You", ...stat(rows.map((r) => r.you)), aheadOfYou: null as number | null },
    ...competitors.map((c) => ({ id: c.id as string | null, name: c.name, ...stat(rows.map((r) => r.competitors[c.id])), aheadOfYou: rows.filter((r) => r.competitors[c.id] != null && (r.you == null || r.competitors[c.id]! < r.you)).length })),
  ];
  return { keywords: rows, summary, checked: rows.length };
}

export async function gapReport(user: SessionUser, companyId: string, ours: string, competitorDomains: string[], f: { type?: GapType; q?: string; minVolume?: number } = {}) {
  assertCompany(await getScope(user), companyId);
  const location = await researchLocation(companyId);
  if (!competitorDomains.length) throw badRequest("Choose at least one competitor");
  const sets = await db.domainKeyword.findMany({ where: { companyId, location, domain: { in: [ours, ...competitorDomains.slice(0, 5)] } } });
  const by = (d: string) => sets.filter((s) => s.domain === d);
  const coverage = [ours, ...competitorDomains.slice(0, 5)].map((d) => {
    const s = by(d);
    return { domain: d, keywords: s.length, at: s[0]?.capturedAt ?? null, provider: s[0]?.provider ?? null, source: s[0]?.source ?? null };
  });
  const rows = keywordGap(by(ours), Object.fromEntries(competitorDomains.slice(0, 5).map((d) => [d, by(d)])));
  const counts = gapCounts(rows);
  const q = f.q?.toLowerCase();
  const filtered = rows.filter((r) => (!f.type || r.type === f.type) && (!q || r.keyword.toLowerCase().includes(q)) && (!f.minVolume || (r.searchVolume ?? 0) >= f.minVolume));
  const tracked = new Set((await db.keyword.findMany({ where: { companyId, keyword: { in: filtered.slice(0, 1000).map((r) => r.keyword), mode: "insensitive" } }, select: { keyword: true } })).map((k) => k.keyword.toLowerCase()));
  // Provider lists hold at most the top 1,000 keywords by traffic. If the domain ranks for more, "missing" can include
  // keywords you rank for outside that sample — say so instead of presenting it as fact.
  const snap = await db.domainSnapshot.findFirst({ where: { companyId, domain: ours, organicKeywords: { not: null } }, orderBy: { date: "desc" }, select: { organicKeywords: true } });
  const ownStored = by(ours).length;
  const ownTruncated = snap?.organicKeywords != null && snap.organicKeywords > ownStored ? { stored: ownStored, total: snap.organicKeywords } : null;
  return { location, coverage, counts, ownTruncated, total: filtered.length, rows: filtered.slice(0, 1000).map((r) => ({ ...r, tracked: tracked.has(r.keyword.toLowerCase()) })) };
}

/** Add gap keywords to the Keywords module (research pending), carrying their metrics and provenance. */
export async function trackGapKeywords(user: SessionUser, companyId: string, websiteId: string | null, keywords: string[]) {
  assertCompany(await getScope(user), companyId);
  if (websiteId && !(await db.website.findFirst({ where: { id: websiteId, companyId } }))) throw badRequest("Website does not belong to this company");
  const location = await researchLocation(companyId);
  const list = [...new Set(keywords.map((k) => k.trim()).filter(Boolean))].slice(0, 200);
  const meta = await db.domainKeyword.findMany({ where: { companyId, location, keyword: { in: list, mode: "insensitive" } }, orderBy: { capturedAt: "desc" } });
  let created = 0;
  for (const k of list) {
    const m = meta.find((x) => x.keyword.toLowerCase() === k.toLowerCase() && x.searchVolume != null) ?? meta.find((x) => x.keyword.toLowerCase() === k.toLowerCase());
    const exists = await db.keyword.findFirst({ where: { companyId, websiteId, keyword: { equals: k, mode: "insensitive" }, location } });
    if (exists) continue;
    await db.keyword.create({
      data: {
        companyId,
        websiteId,
        keyword: k,
        location,
        searchVolume: m?.searchVolume ?? null,
        cpc: m?.cpc ?? null,
        difficulty: m?.difficulty ?? null,
        intent: m?.intent ?? null,
        source: m ? m.source : "MANUAL",
        metricsProvider: m?.provider ?? null,
        metricsUpdatedAt: m?.capturedAt ?? null,
        notes: "Added from competitor keyword gap",
      },
    });
    created++;
  }
  await audit({ userId: user.id, action: "keyword.from_gap", entityType: "keyword", companyId, summary: `Added ${created} keywords from the competitor keyword gap` });
  return { created };
}
