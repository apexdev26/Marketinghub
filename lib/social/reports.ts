import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { addDaysKey, todayKey } from "@/lib/utils";
import { resolveRange, ymd } from "@/lib/google/ranges";
import { lastCompletePageDay } from "@/lib/meta/pages";
import { engagementOf } from "@/lib/meta/mappers";
import { scopedSocialAccounts } from "./accounts";

const COLS = ["reach", "impressions", "engagement", "newFollowers", "pageViews", "videoViews", "linkClicks"] as const;
type Col = (typeof COLS)[number];
export type SocialTotals = Record<Col, number | null>;

async function sums(accountId: string, start: Date, end: Date): Promise<SocialTotals> {
  const agg = await db.socialMetric.aggregate({ where: { accountId, date: { gte: start, lte: end } }, _sum: { reach: true, impressions: true, engagement: true, newFollowers: true, pageViews: true, videoViews: true, linkClicks: true } });
  // null = the platform/manual data has no value for this metric in the period (shown as "not available", never 0)
  return Object.fromEntries(COLS.map((c) => [c, agg._sum[c] ?? null])) as SocialTotals;
}

/** Follower count on the last day ≤ `day` that has one. */
async function followersAt(accountId: string, day: Date) {
  const r = await db.socialMetric.findFirst({ where: { accountId, date: { lte: day }, followers: { not: null } }, orderBy: { date: "desc" }, select: { followers: true, date: true } });
  return r ? { value: r.followers!, date: r.date } : null;
}

/** "Live API" only while the page is linked, its Meta connection is CONNECTED and a sync succeeded in the last 24 h. */
async function socialSource(acc: { source: string; integrationId: string | null; isActive: boolean; lastSyncedAt: Date | null }) {
  if (acc.source !== "API") return "MANUAL" as const;
  if (!acc.integrationId || !acc.isActive || !acc.lastSyncedAt || Date.now() - acc.lastSyncedAt.getTime() > 24 * 3_600_000) return "API_STALE" as const;
  const integ = await db.integration.findUnique({ where: { id: acc.integrationId }, select: { status: true } });
  return integ?.status === "CONNECTED" ? ("API" as const) : ("API_STALE" as const);
}

export async function socialReport(user: SessionUser, accountId: string, sp: { range?: string; from?: string; to?: string }) {
  const acc = (await scopedSocialAccounts(user)).find((a) => a.id === accountId);
  if (!acc) throw notFound("Social account");
  const cov = await db.socialMetric.aggregate({ where: { accountId }, _min: { date: true }, _max: { date: true } });
  const api = acc.source === "API";
  // API pages: days are complete up to yesterday (Pacific). Manual accounts: numbers may be entered up to today.
  const lastComplete = api ? lastCompletePageDay() : todayKey();
  const r = resolveRange(sp, "28d", { today: api ? addDaysKey(lastComplete, 1) : lastComplete, lastComplete });
  const coverageFrom = acc.syncedFrom ?? cov._min.date;
  const comparable = !!coverageFrom && coverageFrom <= r.prevStart;
  const [totals, prev, daily, fEnd, fStartBase] = await Promise.all([
    sums(accountId, r.start, r.end),
    comparable ? sums(accountId, r.prevStart, r.prevEnd) : null,
    db.socialMetric.findMany({ where: { accountId, date: { gte: r.start, lte: r.end } }, orderBy: { date: "asc" } }),
    followersAt(accountId, r.end),
    followersAt(accountId, addDaysKey(r.start, -1)),
  ]);
  const followerGrowth = fEnd && fStartBase ? fEnd.value - fStartBase.value : null;

  // Post performance: posts published in the period (lifetime metrics as last synced / entered).
  const posts = await db.socialPost.findMany({
    where: { accountId, status: "PUBLISHED", publishedAt: { gte: r.start, lt: addDaysKey(r.end, 1) } },
    select: { id: true, title: true, caption: true, publishedAt: true, permalink: true, reach: true, impressions: true, reactions: true, comments: true, shares: true, clicks: true, videoViews: true, metricsSource: true, metricsAt: true, origin: true },
    orderBy: { publishedAt: "desc" },
  });
  const withEng = posts.map((p) => {
    const engagement = engagementOf(p);
    return { ...p, engagement, engagementRate: engagement != null && p.reach ? engagement / p.reach : null };
  });
  const measured = withEng.filter((p) => p.engagement != null && p.reach);
  const postTotals = {
    count: posts.length,
    engagement: withEng.some((p) => p.engagement != null) ? withEng.reduce((a, p) => a + (p.engagement ?? 0), 0) : null,
    reach: posts.some((p) => p.reach != null) ? posts.reduce((a, p) => a + (p.reach ?? 0), 0) : null,
    clicks: posts.some((p) => p.clicks != null) ? posts.reduce((a, p) => a + (p.clicks ?? 0), 0) : null,
    videoViews: posts.some((p) => p.videoViews != null) ? posts.reduce((a, p) => a + (p.videoViews ?? 0), 0) : null,
    // Engagement rate = engagements ÷ reach over posts that have both numbers
    engagementRate: measured.length ? measured.reduce((a, p) => a + p.engagement!, 0) / measured.reduce((a, p) => a + p.reach!, 0) : null,
    measured: measured.length,
  };

  return {
    account: acc,
    range: r,
    comparable,
    coverage: { from: coverageFrom, to: cov._max.date, partial: !!coverageFrom && coverageFrom > r.start },
    hasData: daily.length > 0 || posts.length > 0,
    totals,
    prev,
    followers: { current: fEnd?.value ?? acc.followers ?? null, asOf: fEnd?.date ?? null, growth: followerGrowth, atStart: fStartBase?.value ?? null },
    trend: daily.map((d) => ({ date: ymd(d.date), reach: d.reach, impressions: d.impressions, engagement: d.engagement, followers: d.followers, newFollowers: d.newFollowers, videoViews: d.videoViews })),
    posts: withEng,
    topPosts: [...withEng].filter((p) => p.engagement != null).sort((a, b) => (b.engagement ?? 0) - (a.engagement ?? 0)).slice(0, 10),
    postTotals,
    source: await socialSource(acc),
  };
}
