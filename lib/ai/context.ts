import "server-only";
import * as cheerio from "cheerio";
import { db } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { safeFetch } from "@/lib/net/safe-fetch";
import { analyzeHtml } from "@/lib/seo/analyzer";
import { addDaysKey, todayKey } from "@/lib/utils";
import { ownDomains } from "@/lib/competitors/competitors";
import { hostOf, sameDomain } from "@/lib/competitors/domains";
import { keywordGap } from "@/lib/competitors/gap-core";
import { researchLocation } from "@/lib/competitors/research";

/**
 * Builders for the data an AI assistant is given. Everything here is read from the platform (or fetched live from
 * the company's/competitors' public pages) and is shown to the reviewer next to the draft. Callers have already
 * checked that the user may access `companyId`.
 */

const n = (v: unknown) => (v == null ? null : Number(v));
const QUESTION = /^(how|what|why|when|where|who|which|can|could|does|do|is|are|should|will|best|vs\b)/i;

export async function companyProfile(companyId: string) {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { name: true, businessCategory: true, website: true, targetCountry: true, targetLocations: true, marketingObjectives: true, brandTerms: true, address: true, phone: true } });
  if (!c) throw notFound("Company");
  const [sites, gbp] = await Promise.all([ownDomains(companyId), db.businessProfile.findFirst({ where: { companyId }, select: { name: true, category: true, address: true, phone: true, averageRating: true, totalReviews: true, description: true } })]);
  return { ...c, websites: sites.map((s) => ({ name: s.name, url: s.url })), googleBusinessProfile: gbp };
}

/** A page of the company (or a competitor) — inventory record and/or a live fetch with readable text. */
export async function pageData(companyId: string, input: { pageId?: string | null; url?: string | null }) {
  let url = input.url ?? null;
  let record: Record<string, unknown> | null = null;
  if (input.pageId) {
    const p = await db.seoPage.findFirst({ where: { id: input.pageId, companyId }, select: { url: true, title: true, metaDescription: true, h1: true, targetKeyword: true, pageType: true, schemaTypes: true } });
    if (!p) throw badRequest("Page not found for this company");
    record = p;
    url = p.url;
  }
  if (!url) return null;
  const host = hostOf(url);
  const allowed = [...(await ownDomains(companyId)).map((o) => o.domain), ...(await db.competitor.findMany({ where: { companyId }, select: { domain: true } })).map((c) => c.domain)];
  if (!allowed.some((d) => sameDomain(host, d))) throw badRequest("The URL must be on one of this company's websites or its competitors' sites");
  try {
    const r = await safeFetch(url, { timeoutMs: 20000 });
    // Redirects must stay on the allowed sites too (an open redirect mustn't pull in any page on the web).
    if (!allowed.some((d) => sameDomain(hostOf(r.url), d))) return { inventory: record, live: null, note: "The page redirected to another site, so its content wasn't used." };
    const a = analyzeHtml(r.body, { url, finalUrl: r.url, statusCode: r.status, redirects: r.redirects, loadMs: r.ms, headers: r.headers });
    const $ = cheerio.load(r.body);
    $("script,style,noscript,svg,nav,footer,header").remove();
    const text = $("body").text().replace(/\s+/g, " ").trim().slice(0, 6000);
    return {
      inventory: record,
      live: { url: a.finalUrl, status: a.statusCode, title: a.title, metaDescription: a.metaDescription, h1: a.h1, h2: a.h2.slice(0, 15), h3: a.h3.slice(0, 15), wordCount: a.wordCount, schemaTypes: a.schemaTypes, canonical: a.canonical, noindex: a.noindex, imagesMissingAlt: a.imagesMissingAlt.length, internalLinks: a.internalLinks.slice(0, 40).map((l) => ({ href: l.href, text: l.text.slice(0, 80) })), externalLinks: a.externalLinks.length },
      textExcerpt: text,
    };
  } catch (e) {
    return { inventory: record, live: null, fetchError: (e as Error).message };
  }
}

export async function trackedKeywords(companyId: string, websiteId?: string | null, take = 60) {
  const rows = await db.keyword.findMany({ where: { companyId, ...(websiteId ? { OR: [{ websiteId }, { websiteId: null }] } : {}) }, orderBy: [{ searchVolume: { sort: "desc", nulls: "last" } }], take, select: { keyword: true, searchVolume: true, difficulty: true, intent: true, currentPosition: true, rankedUrl: true, source: true } });
  return rows.map((k) => ({ ...k, currentPosition: k.currentPosition, label: k.source }));
}

/** Search Console queries (last 28 complete days, totals per query) and the question-shaped ones. */
export async function searchQueries(companyId: string, take = 40) {
  const accounts = await db.searchConsoleAccount.findMany({ where: { companyId, isActive: true }, select: { id: true } });
  if (!accounts.length) return null;
  const end = addDaysKey(todayKey(), -3);
  const start = addDaysKey(end, -27);
  const g = await db.searchPerformance.groupBy({ by: ["query"], where: { accountId: { in: accounts.map((a) => a.id) }, date: { gte: start, lte: end }, query: { not: "" } }, _sum: { clicks: true, impressions: true }, orderBy: { _sum: { impressions: "desc" } }, take: 400 });
  const rows = g.map((r) => ({ query: r.query, clicks: r._sum.clicks ?? 0, impressions: r._sum.impressions ?? 0 }));
  return { period: `${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}`, topQueries: rows.slice(0, take), questions: rows.filter((r) => QUESTION.test(r.query) || r.query.includes("?")).slice(0, take) };
}

/** Keyword gap vs the company's competitors (from stored ranked-keyword lists). */
export async function keywordGapData(companyId: string, take = 40) {
  const own = await ownDomains(companyId);
  const comps = await db.competitor.findMany({ where: { companyId, isActive: true }, select: { domain: true, name: true } });
  if (!own.length || !comps.length) return null;
  const location = await researchLocation(companyId);
  const sets = await db.domainKeyword.findMany({ where: { companyId, location, domain: { in: [own[0].domain, ...comps.map((c) => c.domain)] } } });
  if (!sets.length) return null;
  const rows = keywordGap(sets.filter((s) => s.domain === own[0].domain), Object.fromEntries(comps.map((c) => [c.domain, sets.filter((s) => s.domain === c.domain)])));
  return { you: own[0].domain, missing: rows.filter((r) => r.type === "missing").slice(0, take).map((r) => ({ keyword: r.keyword, best: r.best, bestDomain: r.bestDomain, volume: r.searchVolume })), weak: rows.filter((r) => r.type === "weak").slice(0, take / 2).map((r) => ({ keyword: r.keyword, you: r.you, best: r.best, volume: r.searchVolume })) };
}

export async function competitorData(companyId: string, competitorId?: string | null) {
  const comps = await db.competitor.findMany({ where: { companyId, isActive: true, ...(competitorId ? { id: competitorId } : {}) }, select: { id: true, name: true, domain: true } });
  if (competitorId && !comps.length) throw badRequest("Competitor not found for this company");
  const own = await ownDomains(companyId);
  const domains = [...own.map((o) => o.domain), ...comps.map((c) => c.domain)];
  const [snaps, scans, ads] = await Promise.all([
    db.domainSnapshot.findMany({ where: { companyId, domain: { in: domains } }, orderBy: [{ date: "desc" }], select: { domain: true, date: true, provider: true, organicKeywords: true, organicTop10: true, organicTraffic: true, referringDomains: true, backlinks: true, domainRank: true, rankScale: true } }),
    db.siteScan.findMany({ where: { companyId, domain: { in: domains }, status: "COMPLETED" }, orderBy: { startedAt: "desc" }, distinct: ["domain"], select: { domain: true, data: true } }),
    db.competitorAd.findMany({ where: { competitorId: { in: comps.map((c) => c.id) } }, select: { competitorId: true, isActive: true, titles: true, bodies: true, themes: true, platform: true }, take: 200 }),
  ]);
  const latest = (d: string) => snaps.find((s) => s.domain === d) ?? null;
  const scanOf = (d: string) => {
    const s = scans.find((x) => x.domain === d)?.data as { sitemap?: unknown; content?: { urls?: number; perMonth?: { count: number }[]; avgWordCount?: number | null }; schemaTypes?: unknown; themes?: unknown; sections?: unknown } | undefined;
    return s ? { sitemap: s.sitemap, contentUrls: s.content?.urls, contentLast12Months: s.content?.perMonth?.reduce((a, m) => a + m.count, 0), avgContentWords: s.content?.avgWordCount, sections: s.sections, schemaTypes: s.schemaTypes, themes: s.themes } : null;
  };
  return {
    note: "organicTraffic is a third-party provider ESTIMATE, not measured traffic.",
    you: own.map((o) => ({ name: o.name, domain: o.domain, metrics: latest(o.domain), site: scanOf(o.domain) })),
    competitors: comps.map((c) => ({ name: c.name, domain: c.domain, metrics: latest(c.domain), site: scanOf(c.domain), ads: { total: ads.filter((a) => a.competitorId === c.id).length, active: ads.filter((a) => a.competitorId === c.id && a.isActive).length, sampleHeadlines: ads.filter((a) => a.competitorId === c.id).flatMap((a) => a.titles).slice(0, 8), themes: [...new Set(ads.filter((a) => a.competitorId === c.id).flatMap((a) => a.themes))] } })),
  };
}

export async function aeoData(companyId: string, promptId?: string | null) {
  const prompts = await db.aeoPrompt.findMany({ where: { companyId, ...(promptId ? { id: promptId } : {}) }, select: { id: true, prompt: true, topic: true, results: { orderBy: { checkedAt: "desc" }, take: 10, select: { platform: true, checkedAt: true, answered: true, brandMentioned: true, cited: true, citedDomains: true, competitorsMentioned: true, answerExcerpt: true, source: true } } }, take: 50 });
  if (promptId && !prompts.length) throw badRequest("AEO question not found for this company");
  const comps = new Map((await db.competitor.findMany({ where: { companyId }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  return prompts.map((p) => {
    const latest = new Map<string, (typeof p.results)[number]>();
    for (const r of p.results) if (!latest.has(r.platform)) latest.set(r.platform, r);
    return { question: p.prompt, topic: p.topic, latestByEngine: [...latest.values()].map((r) => ({ engine: r.platform, date: r.checkedAt.toISOString().slice(0, 10), answered: r.answered, brandMentioned: r.brandMentioned, brandCited: r.cited, citedDomains: r.citedDomains.slice(0, 10), competitorsMentioned: r.competitorsMentioned.map((id) => comps.get(id) ?? id), excerpt: r.answerExcerpt?.slice(0, 400), source: r.source })) };
  });
}

/** Measured performance for a period vs the previous period of equal length (each block labelled with its source). */
export async function performanceData(companyId: string, days: number) {
  const end = addDaysKey(todayKey(), -1);
  const start = addDaysKey(end, -(days - 1));
  const pEnd = addDaysKey(start, -1);
  const pStart = addDaysKey(pEnd, -(days - 1));
  const range = (a: Date, b: Date) => ({ gte: a, lte: b });
  const ga = await db.analyticsAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, displayName: true, source: true } });
  const gaSum = async (a: Date, b: Date) => {
    if (!ga.length) return null;
    const s = await db.analyticsMetric.aggregate({ where: { accountId: { in: ga.map((x) => x.id) }, dimension: "total", date: range(a, b) }, _sum: { sessions: true, newUsers: true, engagedSessions: true, conversions: true } });
    return { sessions: s._sum.sessions, newUsers: s._sum.newUsers, engagedSessions: s._sum.engagedSessions, keyEvents: s._sum.conversions };
  };
  const gsc = await db.searchConsoleAccount.findMany({ where: { companyId, isActive: true }, select: { id: true } });
  const gscSum = async (a: Date, b: Date) => {
    if (!gsc.length) return null;
    const s = await db.searchPerformance.aggregate({ where: { accountId: { in: gsc.map((x) => x.id) }, query: "", page: "", country: "", device: "", appearance: "", date: range(a, b) }, _sum: { clicks: true, impressions: true } });
    return { clicks: s._sum.clicks, impressions: s._sum.impressions, ctr: s._sum.impressions ? Math.round(((s._sum.clicks ?? 0) / s._sum.impressions) * 10000) / 100 : null };
  };
  const ads = await db.adAccount.findMany({ where: { companyId }, select: { id: true, name: true, platform: true, currency: true, source: true } });
  const adSum = async (a: Date, b: Date) =>
    Promise.all(
      ads.map(async (x) => {
        const s = await db.adMetric.aggregate({ where: { campaign: { accountId: x.id }, level: "campaign", date: range(a, b) }, _sum: { spend: true, clicks: true, impressions: true, conversions: true, leads: true } });
        return { account: x.name, platform: x.platform, currency: x.currency, source: x.source, spend: n(s._sum.spend), clicks: s._sum.clicks, impressions: s._sum.impressions, conversions: s._sum.conversions, leads: s._sum.leads };
      }),
    );
  const social = await db.socialAccount.findMany({ where: { companyId }, select: { id: true, name: true, platform: true } });
  const socialSum = async (a: Date, b: Date) =>
    Promise.all(
      social.map(async (x) => {
        const s = await db.socialMetric.aggregate({ where: { accountId: x.id, date: range(a, b) }, _sum: { reach: true, engagement: true, newFollowers: true } });
        return { account: x.name, platform: x.platform, reach: s._sum.reach, engagement: s._sum.engagement, newFollowers: s._sum.newFollowers };
      }),
    );
  const [gaC, gaP, gscC, gscP, adC, adP, soC, soP, tasks, reviews] = await Promise.all([
    gaSum(start, end), gaSum(pStart, pEnd), gscSum(start, end), gscSum(pStart, pEnd), adSum(start, end), adSum(pStart, pEnd), socialSum(start, end), socialSum(pStart, pEnd),
    db.task.groupBy({ by: ["status"], where: { companyId, updatedAt: { gte: start } }, _count: true }),
    db.review.aggregate({ where: { profile: { companyId }, reviewedAt: { gte: start } }, _count: true, _avg: { rating: true } }),
  ]);
  const overdue = await db.task.count({ where: { companyId, status: { not: "COMPLETED" }, dueDate: { lt: todayKey() } } });
  return {
    period: { current: `${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}`, previous: `${pStart.toISOString().slice(0, 10)} → ${pEnd.toISOString().slice(0, 10)}` },
    note: "Numbers are as stored in the workspace (API syncs or manual entries). null = no data. Never sum amounts across currencies.",
    ga4: gaC ? { current: gaC, previous: gaP } : "not connected",
    searchConsole: gscC ? { current: gscC, previous: gscP } : "not connected",
    ads: ads.length ? ads.map((a, i) => ({ ...adC[i], previous: { spend: adP[i].spend, clicks: adP[i].clicks, conversions: adP[i].conversions, leads: adP[i].leads } })) : "no ad accounts",
    social: social.length ? social.map((s, i) => ({ ...soC[i], previous: { reach: soP[i].reach, engagement: soP[i].engagement, newFollowers: soP[i].newFollowers } })) : "no social accounts",
    tasks: { updatedInPeriodByStatus: Object.fromEntries(tasks.map((t) => [t.status, t._count])), overdueNow: overdue },
    reviews: { newInPeriod: reviews._count, averageRating: reviews._avg.rating ? Math.round(reviews._avg.rating * 10) / 10 : null },
  };
}

export async function reviewData(companyId: string, reviewId: string) {
  const r = await db.review.findFirst({ where: { id: reviewId, profile: { companyId } }, select: { reviewerName: true, rating: true, content: true, reviewedAt: true, replyText: true, profile: { select: { name: true, category: true } } } });
  if (!r) throw badRequest("Review not found for this company");
  return r;
}
