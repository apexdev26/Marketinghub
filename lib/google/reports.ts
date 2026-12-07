import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { notFound } from "@/lib/errors";
import { ga4RunReport } from "./clients";
import { expectedCtr } from "./mappers";
import { resolveRange, todayIn, ymd } from "./ranges";
import { todayKey } from "@/lib/utils";

// ───────────── access ─────────────

export async function scopedGa4Accounts(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  return db.analyticsAccount.findMany({
    where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] },
    include: { company: { select: { id: true, name: true } }, website: { select: { id: true, name: true, url: true } } },
    orderBy: [{ company: { name: "asc" } }, { displayName: "asc" }],
  });
}

export async function scopedGscAccounts(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  return db.searchConsoleAccount.findMany({
    where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] },
    include: { company: { select: { id: true, name: true } }, website: { select: { id: true, name: true, url: true } } },
    orderBy: [{ company: { name: "asc" } }, { siteUrl: "asc" }],
  });
}

// ───────────── GA4 ─────────────

type Totals = { users: number; activeUsers: number; newUsers: number; sessions: number; engagedSessions: number; engagementSec: number; conversions: number };
const zero = (): Totals => ({ users: 0, activeUsers: 0, newUsers: 0, sessions: 0, engagedSessions: 0, engagementSec: 0, conversions: 0 });
type SumRow = { users: number | null; activeUsers: number | null; newUsers: number | null; sessions: number | null; engagedSessions: number | null; engagementSec: number | null; conversions: number | null };

async function ga4Sum(accountId: string, start: Date, end: Date, dimension: string) {
  return db.analyticsMetric.groupBy({
    by: dimension === "total" ? ["date"] : ["dimensionValue"],
    where: { accountId, dimension, date: { gte: start, lte: end } },
    _sum: { users: true, activeUsers: true, newUsers: true, sessions: true, engagedSessions: true, engagementSec: true, conversions: true },
  });
}
const toTotals = (s: SumRow): Totals => ({
  users: s.users ?? 0,
  activeUsers: s.activeUsers ?? s.users ?? 0, // manual rows may only carry users
  newUsers: s.newUsers ?? 0,
  sessions: s.sessions ?? 0,
  engagedSessions: s.engagedSessions ?? 0,
  engagementSec: s.engagementSec ?? 0,
  conversions: s.conversions ?? 0,
});

// Exact (de-duplicated) users for a period come from a live GA4 call; cached briefly. Daily sums would double-count.
const usersCache = new Map<string, { at: number; users: number; newUsers: number; activeUsers: number }>();
async function liveUsers(acc: { id: string; integrationId: string | null; propertyId: string }, start: Date, end: Date) {
  if (!acc.integrationId) return null;
  const k = `${acc.id}:${ymd(start)}:${ymd(end)}`;
  const c = usersCache.get(k);
  if (c && Date.now() - c.at < 30 * 60_000) return c;
  try {
    const r = await ga4RunReport(acc.integrationId, acc.propertyId, { startDate: ymd(start), endDate: ymd(end), dimensions: [] });
    const m = (r.rows?.[0]?.metricValues ?? []).map((x) => Number(x.value));
    const at = (name: string) => m[r.metricNames.indexOf(name)] ?? 0;
    const v = { at: Date.now(), users: at("totalUsers"), newUsers: at("newUsers"), activeUsers: at("activeUsers") };
    usersCache.set(k, v);
    return v;
  } catch {
    return null;
  }
}

/** First/last calendar day of stored totals — what the database can actually answer for. */
async function ga4Coverage(accountId: string) {
  const agg = await db.analyticsMetric.aggregate({ where: { accountId, dimension: "total" }, _min: { date: true }, _max: { date: true } });
  return { from: agg._min.date, to: agg._max.date };
}

/** Disconnected API sources keep their history but are labelled stale. */
export const sourceLabel = (acc: { source: "API" | "MANUAL" | "ESTIMATE"; integrationId: string | null; isActive: boolean }) =>
  acc.source === "API" && (!acc.integrationId || !acc.isActive) ? "API_STALE" : acc.source;

export async function ga4Report(user: SessionUser, accountId: string, sp: { range?: string; from?: string; to?: string }) {
  const accounts = await scopedGa4Accounts(user);
  const acc = accounts.find((a) => a.id === accountId);
  if (!acc) throw notFound("Analytics property");
  const cov = await ga4Coverage(acc.id);
  const today = acc.source === "MANUAL" && cov.to ? cov.to : todayIn(acc.timeZone);
  const r = resolveRange(sp, "28d", { today, lastComplete: acc.source === "MANUAL" && cov.to ? cov.to : undefined });
  // Comparisons are only shown when BOTH periods are fully covered by stored data — never against empty history.
  const covered = (s: Date, e: Date) => !!cov.from && !!cov.to && s >= cov.from && e <= (cov.to > r.end ? cov.to : r.end);
  const curCovered = covered(r.start, r.end);
  const comparable = curCovered && covered(r.prevStart, r.prevEnd);
  const live = acc.integrationId && acc.isActive && curCovered;
  const [cur, prev, liveCur, livePrev, channels, channelsPrev, pages, countries, devices] = await Promise.all([
    ga4Sum(acc.id, r.start, r.end, "total"),
    comparable ? ga4Sum(acc.id, r.prevStart, r.prevEnd, "total") : Promise.resolve([]),
    live ? liveUsers(acc, r.start, r.end) : Promise.resolve(null),
    live && comparable ? liveUsers(acc, r.prevStart, r.prevEnd) : Promise.resolve(null),
    ga4Sum(acc.id, r.start, r.end, "channel"),
    comparable ? ga4Sum(acc.id, r.prevStart, r.prevEnd, "channel") : Promise.resolve([]),
    ga4Sum(acc.id, r.start, r.end, "page"),
    ga4Sum(acc.id, r.start, r.end, "country"),
    ga4Sum(acc.id, r.start, r.end, "device"),
  ]);
  const add = (rows: { _sum: SumRow }[]) =>
    rows.reduce((t, x) => {
      const v = toTotals(x._sum);
      (Object.keys(t) as (keyof Totals)[]).forEach((k) => (t[k] += v[k]));
      return t;
    }, zero());
  const totals = add(cur);
  const prevTotals = add(prev);
  // Users: exact from GA4 when the live call succeeds for a fully-synced period; otherwise the sum of daily users
  // (labelled approximate). The previous period uses the same method as the current one, never a mix.
  const usersExact = !!liveCur && (!comparable || !!livePrev);
  if (usersExact && liveCur) Object.assign(totals, { users: liveCur.users, newUsers: liveCur.newUsers, activeUsers: liveCur.activeUsers || totals.activeUsers });
  if (usersExact && livePrev) Object.assign(prevTotals, { users: livePrev.users, newUsers: livePrev.newUsers, activeUsers: livePrev.activeUsers || prevTotals.activeUsers });
  // GA4: average engagement time per active user = userEngagementDuration / activeUsers
  const derived = (t: Totals) => ({ ...t, engagementRate: t.sessions ? t.engagedSessions / t.sessions : 0, avgEngagementSec: t.activeUsers ? t.engagementSec / t.activeUsers : 0 });
  const trend = cur
    .map((d) => ({ date: ymd(d.date as Date), sessions: d._sum.sessions ?? 0, users: d._sum.users ?? 0, conversions: d._sum.conversions ?? 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const prevMap = new Map((channelsPrev as { dimensionValue: string; _sum: SumRow }[]).map((c) => [c.dimensionValue, c._sum.sessions ?? 0]));
  const list = (rows: { dimensionValue: string; _sum: SumRow }[], n: number) =>
    rows
      .map((x) => ({ name: x.dimensionValue || "(not set)", ...derived(toTotals(x._sum)) }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, n);
  return {
    range: r,
    account: acc,
    source: sourceLabel(acc),
    usersExact,
    comparable,
    coverage: { from: cov.from, to: cov.to, partial: !curCovered && !!cov.from },
    totals: derived(totals),
    prev: comparable ? derived(prevTotals) : null,
    trend,
    channels: list(channels as never, 20).map((c) => ({ ...c, prevSessions: comparable ? (prevMap.get(c.name) ?? 0) : null })),
    pages: list(pages as never, 25),
    countries: list(countries as never, 15),
    devices: list(devices as never, 5),
    hasData: cur.length > 0,
  };
}

// ───────────── Search Console ─────────────

type Agg = { key: string; clicks: number; impressions: number; ctr: number; position: number };

async function gscAgg(accountId: string, dim: "query" | "page" | "country" | "device" | "appearance" | null, start: Date, end: Date, limit = 5000): Promise<Agg[]> {
  const col = dim ? Prisma.raw(`"${dim}"`) : Prisma.raw(`''`);
  const filter = dim ? Prisma.sql`AND ${col} <> ''` : Prisma.sql`AND "query" = '' AND "page" = '' AND "country" = '' AND "device" = '' AND "appearance" = ''`;
  const rows = await db.$queryRaw<{ key: string; clicks: bigint; impressions: bigint; posw: number | null }[]>`
    SELECT ${col} AS key, SUM(clicks)::bigint AS clicks, SUM(impressions)::bigint AS impressions,
           SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS posw
    FROM "SearchPerformance"
    WHERE "accountId" = ${accountId} AND "date" >= ${start} AND "date" <= ${end} ${filter}
    GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT ${limit}`;
  return rows.map((r) => {
    const clicks = Number(r.clicks);
    const impressions = Number(r.impressions);
    return { key: r.key, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: Number(r.posw ?? 0) };
  });
}

/** Totals and per-day trend built from query rows — used when only breakdown rows exist (e.g. a manual CSV of queries). */
async function gscFromQueries(accountId: string, start: Date, end: Date) {
  const rows = await db.$queryRaw<{ date: Date; clicks: bigint; impressions: bigint; posw: number | null }[]>`
    SELECT "date", SUM(clicks)::bigint AS clicks, SUM(impressions)::bigint AS impressions, SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS posw
    FROM "SearchPerformance" WHERE "accountId" = ${accountId} AND "date" >= ${start} AND "date" <= ${end} AND "query" <> ''
    GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ date: r.date, clicks: Number(r.clicks), impressions: Number(r.impressions), ctr: Number(r.impressions) ? Number(r.clicks) / Number(r.impressions) : 0, position: Number(r.posw ?? 0) }));
}

export async function gscReport(user: SessionUser, accountId: string, sp: { range?: string; from?: string; to?: string }) {
  const accounts = await scopedGscAccounts(user);
  const acc = accounts.find((a) => a.id === accountId);
  if (!acc) throw notFound("Search Console property");
  // Search Console data lags 2–3 days: anchor every preset on the latest day we actually have.
  const cov = await db.searchPerformance.aggregate({ where: { accountId: acc.id }, _min: { date: true }, _max: { date: true } });
  const latest = cov._max.date ?? todayKey();
  const r = resolveRange(sp, "28d", { today: latest, lastComplete: latest });
  const covered = (s: Date) => !!cov._min.date && s >= cov._min.date;
  const comparable = covered(r.start) && covered(r.prevStart);
  const none = Promise.resolve([] as Agg[]);
  const [tot, totPrev, queries, queriesPrev, pages, pagesPrev, countries, devices, appearance, dailyTotals] = await Promise.all([
    gscAgg(acc.id, null, r.start, r.end),
    comparable ? gscAgg(acc.id, null, r.prevStart, r.prevEnd) : none,
    gscAgg(acc.id, "query", r.start, r.end),
    comparable ? gscAgg(acc.id, "query", r.prevStart, r.prevEnd) : none,
    gscAgg(acc.id, "page", r.start, r.end),
    comparable ? gscAgg(acc.id, "page", r.prevStart, r.prevEnd) : none,
    gscAgg(acc.id, "country", r.start, r.end, 20),
    gscAgg(acc.id, "device", r.start, r.end, 5),
    gscAgg(acc.id, "appearance", r.start, r.end, 20),
    db.searchPerformance.findMany({ where: { accountId: acc.id, date: { gte: r.start, lte: r.end }, query: "", page: "", country: "", device: "", appearance: "" }, orderBy: { date: "asc" }, select: { date: true, clicks: true, impressions: true, ctr: true, position: true } }),
  ]);
  const empty = { key: "", clicks: 0, impressions: 0, ctr: 0, position: 0 };
  // No daily-total rows but query rows exist (manual query CSV): derive totals from queries and say so.
  let totalsFromQueries = false;
  let daily: { date: Date; clicks: number; impressions: number; ctr: number; position: number }[] = dailyTotals;
  let totals = tot[0] ?? empty;
  let prevTotals = totPrev[0] ?? empty;
  if (!dailyTotals.length && queries.length) {
    totalsFromQueries = true;
    daily = await gscFromQueries(acc.id, r.start, r.end);
    const sum = (rows: typeof daily) => {
      const clicks = rows.reduce((a, x) => a + x.clicks, 0);
      const impressions = rows.reduce((a, x) => a + x.impressions, 0);
      return { key: "", clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? rows.reduce((a, x) => a + x.position * x.impressions, 0) / impressions : 0 };
    };
    totals = sum(daily);
    prevTotals = comparable ? sum(await gscFromQueries(acc.id, r.prevStart, r.prevEnd)) : empty;
  }
  const join = (cur: Agg[], prev: Agg[]) => {
    const pm = new Map(prev.map((p) => [p.key, p]));
    return cur.map((c) => {
      const p = pm.get(c.key);
      return { ...c, prevClicks: p?.clicks ?? 0, prevImpressions: p?.impressions ?? 0, prevPosition: p?.position ?? null, clickDelta: c.clicks - (p?.clicks ?? 0), positionDelta: p ? p.position - c.position : null, gone: false };
    });
  };
  const gone = (cur: Agg[], prev: Agg[]) =>
    prev.filter((p) => !cur.some((c) => c.key === p.key)).map((p) => ({ ...empty, key: p.key, prevClicks: p.clicks, prevImpressions: p.impressions, prevPosition: p.position, clickDelta: -p.clicks, positionDelta: null, gone: true }));
  const q = join(queries, queriesPrev);
  const pg = join(pages, pagesPrev);
  const goneQ = gone(queries, queriesPrev);
  const goneP = gone(pages, pagesPrev);
  const minImpr = Math.max(10, Math.round(r.days * 1.5));

  // Period-over-period opportunities need a comparable previous period; the rest only need the current one.
  const opportunities = {
    gainingKeywords: comparable ? q.filter((x) => x.positionDelta != null && x.positionDelta >= 1 && x.impressions >= minImpr).sort((a, b) => b.positionDelta! - a.positionDelta!).slice(0, 15) : [],
    losingKeywords: comparable
      ? [...q.filter((x) => x.positionDelta != null && x.positionDelta <= -1 && x.prevImpressions >= minImpr).sort((a, b) => a.positionDelta! - b.positionDelta!), ...goneQ.filter((x) => x.prevImpressions >= minImpr * 2)].slice(0, 15)
      : [],
    pagesLosingClicks: comparable ? [...pg, ...goneP].filter((x) => x.prevClicks >= 5 && x.clickDelta <= -Math.max(3, x.prevClicks * 0.2)).sort((a, b) => a.clickDelta - b.clickDelta).slice(0, 15) : [],
    pagesGainingImpressions: comparable ? pg.filter((x) => x.impressions - x.prevImpressions >= Math.max(minImpr, x.prevImpressions * 0.2)).sort((a, b) => b.impressions - b.prevImpressions - (a.impressions - a.prevImpressions)).slice(0, 15) : [],
    lowCtrPages: pg.filter((x) => x.impressions >= minImpr * 5 && x.position <= 10 && x.ctr < expectedCtr(x.position) * 0.5).sort((a, b) => b.impressions - a.impressions).slice(0, 15),
    strikingDistance: q.filter((x) => x.position > 10 && x.position <= 20 && x.impressions >= minImpr * 2).sort((a, b) => b.impressions - a.impressions).slice(0, 15),
  };
  return {
    range: r,
    account: acc,
    source: sourceLabel(acc),
    comparable,
    totalsFromQueries,
    coverage: { from: cov._min.date, to: cov._max.date, partial: !covered(r.start) && !!cov._min.date },
    totals,
    prev: comparable ? prevTotals : null,
    trend: daily.map((d) => ({ date: ymd(d.date), clicks: d.clicks, impressions: d.impressions, ctr: d.ctr, position: d.position })),
    queries: q.slice(0, 50),
    pages: pg.slice(0, 50),
    countries,
    devices,
    appearance,
    opportunities,
    hasData: daily.length > 0,
  };
}

// ───────────── Business Profile ─────────────

export async function scopedProfiles(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  return db.businessProfile.findMany({
    where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] },
    include: { company: { select: { id: true, name: true } } },
    orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
  });
}

export async function reviewDashboard(user: SessionUser, companyId?: string, profileId?: string) {
  const profiles = await scopedProfiles(user, companyId);
  const ids = profileId ? profiles.filter((p) => p.id === profileId).map((p) => p.id) : profiles.map((p) => p.id);
  const where = { profileId: { in: ids } };
  const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11, 1));
  const [count, avg, dist, unanswered, pendingApproval, monthly] = await Promise.all([
    db.review.count({ where }),
    db.review.aggregate({ where, _avg: { rating: true } }),
    db.review.groupBy({ by: ["rating"], where, _count: true }),
    db.review.count({ where: { ...where, replyText: null, responses: { none: { status: "PUBLISHED" } } } }),
    db.reviewResponse.count({ where: { status: "PENDING_APPROVAL", review: where } }),
    ids.length
      ? db.$queryRaw<{ month: string; reviews: bigint; avg: number }[]>`
          SELECT to_char(date_trunc('month', "reviewedAt"), 'YYYY-MM') AS month, COUNT(*)::bigint AS reviews, AVG(rating)::float AS avg
          FROM "Review" WHERE "profileId" IN (${Prisma.join(ids)}) AND "reviewedAt" >= ${since}
          GROUP BY 1 ORDER BY 1`
      : Promise.resolve([]),
  ]);
  const byStar = Object.fromEntries([1, 2, 3, 4, 5].map((s) => [s, dist.find((d) => d.rating === s)?._count ?? 0]));
  // Google's own figures (all-time, incl. reviews older than the API window) when connected
  const googleTotal = profiles.filter((p) => ids.includes(p.id) && p.totalReviews != null).reduce((a, p) => a + (p.totalReviews ?? 0), 0);
  return {
    profiles,
    total: count,
    googleTotal: googleTotal || null,
    average: avg._avg.rating,
    fiveStar: byStar[5],
    oneStar: byStar[1],
    byStar,
    unanswered,
    pendingApproval,
    monthly: monthly.map((m) => ({ month: m.month, reviews: Number(m.reviews), avg: Math.round(m.avg * 10) / 10 })),
  };
}
