import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { addDaysKey } from "@/lib/utils";
import { resolveRange, todayIn, ymd } from "@/lib/google/ranges";
import { adKpis } from "./mappers";
import { scopedAdAccounts } from "./accounts";

export const AD_LEVELS = ["campaign", "adgroup", "ad", "keyword", "search_terms"] as const;
export type AdLevel = (typeof AD_LEVELS)[number];

const SUM = { spend: true, impressions: true, clicks: true, reach: true, linkClicks: true, leads: true, conversions: true, conversionValue: true, videoViews: true } as const;
type Agg = { spend: Prisma.Decimal | null; impressions: number | null; clicks: number | null; reach: number | null; linkClicks: number | null; leads: number | null; conversions: number | null; conversionValue: Prisma.Decimal | null; videoViews: number | null };

export type AdTotals = ReturnType<typeof toTotals>;
function toTotals(s: Agg) {
  const t = {
    spend: Number(s.spend ?? 0),
    impressions: s.impressions ?? 0,
    clicks: s.clicks ?? 0,
    reach: s.reach, // sum of daily reach — people reached on several days are counted again
    linkClicks: s.linkClicks,
    leads: s.leads, // null = the platform doesn't report leads for this account
    conversions: s.conversions,
    conversionValue: s.conversionValue == null ? null : Number(s.conversionValue),
    videoViews: s.videoViews,
  };
  return { ...t, ...adKpis(t) };
}

async function totals(accountId: string, start: Date, end: Date) {
  const a = await db.adMetric.aggregate({ where: { campaign: { accountId }, level: "campaign", date: { gte: start, lte: end } }, _sum: SUM });
  return toTotals(a._sum as Agg);
}

/** Month-to-date spend vs the agreed monthly budget, in the account's time zone. */
export async function budgetPacing(acc: { id: string; monthlyBudget: Prisma.Decimal | null; timeZone: string | null; source: string; lastSyncedAt?: Date | null }, today = todayIn(acc.timeZone)) {
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const daysInMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
  const daysElapsed = today.getUTCDate();
  const yesterday = addDaysKey(today, -1);
  const [mtd, budgets, lastRow] = await Promise.all([
    db.adMetric.aggregate({ where: { campaign: { accountId: acc.id }, level: "campaign", date: { gte: monthStart, lte: today } }, _sum: { spend: true } }),
    db.adCampaign.aggregate({ where: { accountId: acc.id, removed: false, status: { in: ["ACTIVE", "ENABLED"] }, OR: [{ endDate: null }, { endDate: { gte: today } }] }, _sum: { dailyBudget: true } }),
    acc.source === "API" ? null : db.adMetric.findFirst({ where: { campaign: { accountId: acc.id }, level: "campaign" }, orderBy: { date: "desc" }, select: { date: true } }),
  ]);
  const spend = Number(mtd._sum.spend ?? 0);
  const budget = acc.monthlyBudget == null ? null : Number(acc.monthlyBudget);
  // Projection from COMPLETE days that we actually have data for: API → the day before the last successful sync
  // (that day was still running); manual → the last imported day. Never divide by days whose spend we don't know.
  const syncedDay = acc.source === "API" ? (acc.lastSyncedAt ? todayIn(acc.timeZone, acc.lastSyncedAt) : null) : null;
  const known = acc.source === "API" ? (syncedDay ? addDaysKey(syncedDay, -1) : null) : (lastRow?.date ?? null);
  const through = known && known < yesterday ? known : known ? yesterday : null;
  const complete = through && through >= monthStart ? Math.round((through.getTime() - monthStart.getTime()) / 864e5) + 1 : 0;
  const spendComplete = complete ? Number((await db.adMetric.aggregate({ where: { campaign: { accountId: acc.id }, level: "campaign", date: { gte: monthStart, lte: through! } }, _sum: { spend: true } }))._sum.spend ?? 0) : 0;
  const projected = complete ? (spendComplete / complete) * daysInMonth : null;
  // More than a day behind (sync failing, import not updated): month-to-date spend is a floor, not the real figure.
  const stale = !through || through < addDaysKey(yesterday, -1);
  return {
    dataThrough: through ? ymd(through) : null,
    stale,
    month: ymd(monthStart).slice(0, 7),
    spend,
    budget,
    pct: budget ? spend / budget : null,
    projected,
    projectedPct: budget && projected != null ? projected / budget : null,
    dailyBudgetTotal: budgets._sum.dailyBudget == null ? null : Number(budgets._sum.dailyBudget),
    daysElapsed,
    daysInMonth,
  };
}

export async function adsReport(user: SessionUser, accountId: string, sp: { range?: string; from?: string; to?: string; level?: string; campaignId?: string }) {
  const acc = (await scopedAdAccounts(user)).find((a) => a.id === accountId);
  if (!acc) throw notFound("Ad account");
  const cov = await db.adMetric.aggregate({ where: { campaign: { accountId } }, _min: { date: true }, _max: { date: true } });
  const api = acc.source === "API";
  const today = api ? todayIn(acc.timeZone) : (cov._max.date ?? undefined);
  const r = resolveRange(sp, "28d", { today, lastComplete: api ? undefined : today });
  const coverageFrom = acc.syncedFrom ?? cov._min.date;
  const comparable = !!coverageFrom && coverageFrom <= r.prevStart;
  const level: AdLevel = (AD_LEVELS as readonly string[]).includes(sp.level ?? "") ? (sp.level as AdLevel) : "campaign";
  const campaignFilter = sp.campaignId ? { campaignId: sp.campaignId } : {};

  const [cur, prev, daily, campaigns] = await Promise.all([
    totals(accountId, r.start, r.end),
    comparable ? totals(accountId, r.prevStart, r.prevEnd) : null,
    db.adMetric.groupBy({ by: ["date"], where: { campaign: { accountId }, level: "campaign", date: { gte: r.start, lte: r.end } }, _sum: { spend: true, clicks: true, impressions: true, conversions: true, leads: true }, orderBy: { date: "asc" } }),
    db.adCampaign.findMany({ where: { accountId }, select: { id: true, externalId: true, name: true, status: true, objective: true, channelType: true, dailyBudget: true, lifetimeBudget: true, removed: true } }),
  ]);
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));

  type RowOut = { key: string; name: string; sub?: string | null; status?: string | null; campaignId?: string; budget?: number | null; lifetimeBudget?: number | null; qualityScore?: number | null; removed?: boolean } & AdTotals;
  let rows: RowOut[] = [];
  const range = { gte: r.start, lte: r.end };
  if (level === "search_terms") {
    const g = await db.adSearchTerm.groupBy({ by: ["term", "matchType"], where: { campaign: { accountId }, ...campaignFilter, date: range }, _sum: { spend: true, impressions: true, clicks: true, conversions: true, conversionValue: true }, orderBy: { _sum: { clicks: "desc" } }, take: 500 });
    rows = g.map((x) => ({ key: `${x.term}|${x.matchType}`, name: x.term, sub: x.matchType, ...toTotals({ ...x._sum, reach: null, linkClicks: null, leads: null, videoViews: null } as Agg) }));
  } else {
    const g = await db.adMetric.groupBy({ by: ["campaignId", "entityId"], where: { campaign: { accountId }, ...campaignFilter, level, date: range }, _sum: SUM, orderBy: { _sum: { spend: "desc" } }, take: 1000 });
    type Info = { name: string; status?: string | null; sub?: string | null; budget?: number | null; lifetimeBudget?: number | null; qualityScore?: number | null; removed?: boolean };
    const names = new Map<string, Info>();
    if (level === "adgroup") (await db.adGroup.findMany({ where: { campaign: { accountId } } })).forEach((x) => names.set(`${x.campaignId}|${x.externalId}`, { name: x.name, status: x.status, budget: x.dailyBudget == null ? null : Number(x.dailyBudget), removed: x.removed }));
    if (level === "ad") (await db.ad.findMany({ where: { campaign: { accountId } } })).forEach((x) => names.set(`${x.campaignId}|${x.externalId}`, { name: x.name, status: x.status, sub: x.headline ?? x.type, removed: x.removed }));
    if (level === "keyword") (await db.adKeyword.findMany({ where: { campaign: { accountId } } })).forEach((x) => names.set(`${x.campaignId}|${x.adGroupExternalId}~${x.externalId}`, { name: x.text, status: x.status, sub: x.matchType, qualityScore: x.qualityScore, removed: x.removed }));
    rows = g.map((x) => {
      const c = campaignById.get(x.campaignId);
      const n: Info | undefined = level === "campaign" ? { name: c?.name ?? "—", status: c?.status, sub: c?.objective ?? c?.channelType, budget: c?.dailyBudget == null ? null : Number(c.dailyBudget), lifetimeBudget: c?.lifetimeBudget == null ? null : Number(c.lifetimeBudget), removed: c?.removed } : names.get(`${x.campaignId}|${x.entityId}`);
      return { key: `${x.campaignId}|${x.entityId}`, campaignId: x.campaignId, name: n?.name ?? `${level === "keyword" ? "Keyword" : "ID"} ${x.entityId}`, status: n?.status ?? null, sub: level === "campaign" ? n?.sub : [c?.name, n?.sub].filter(Boolean).join(" · "), budget: n?.budget ?? null, lifetimeBudget: n?.lifetimeBudget ?? null, qualityScore: n?.qualityScore ?? null, removed: n?.removed, ...toTotals(x._sum as Agg) };
    });
  }
  // Keywords with a Quality Score but no traffic in the period are still worth listing.
  if (level === "keyword" && rows.length < 1000) {
    const seen = new Set(rows.map((x) => x.key));
    const idle = await db.adKeyword.findMany({ where: { campaign: { accountId }, ...campaignFilter, removed: false }, take: 1000 - rows.length });
    for (const k of idle) {
      const key = `${k.campaignId}|${k.adGroupExternalId}~${k.externalId}`;
      if (!seen.has(key)) rows.push({ key, campaignId: k.campaignId, name: k.text, status: k.status, sub: [campaignById.get(k.campaignId)?.name, k.matchType].filter(Boolean).join(" · "), qualityScore: k.qualityScore, ...toTotals({ spend: null, impressions: 0, clicks: 0, reach: null, linkClicks: null, leads: null, conversions: null, conversionValue: null, videoViews: null }) });
    }
  }

  return {
    account: acc,
    range: r,
    level,
    comparable,
    coverage: { from: coverageFrom, to: cov._max.date, partial: !!coverageFrom && coverageFrom > r.start },
    hasData: daily.length > 0 || rows.length > 0,
    totals: cur,
    prev,
    trend: daily.map((d) => ({ date: ymd(d.date), spend: Number(d._sum.spend ?? 0), clicks: d._sum.clicks ?? 0, impressions: d._sum.impressions ?? 0, conversions: d._sum.conversions ?? 0, leads: d._sum.leads })),
    rows,
    campaigns: campaigns.filter((c) => !c.removed).map((c) => ({ id: c.id, name: c.name })),
    pacing: await budgetPacing(acc),
    source: adSource(acc),
  };
}

/**
 * "Live API" only while the connection actually works: linked, active, its integration CONNECTED and synced in the
 * last 24 h. Otherwise the stored API data is labelled stale.
 */
export function adSource(a: { source: string; integrationId: string | null; isActive: boolean; lastSyncedAt?: Date | null; integration?: { status: string } | null }) {
  if (a.source !== "API") return "MANUAL" as const;
  const fresh = !!a.lastSyncedAt && Date.now() - a.lastSyncedAt.getTime() < 24 * 3_600_000;
  return a.integrationId && a.isActive && (!a.integration || a.integration.status === "CONNECTED") && fresh ? ("API" as const) : ("API_STALE" as const);
}

/** One line per account for the overview (amounts stay in each account's own currency — never summed across currencies). */
export async function adsOverview(user: SessionUser, companyId: string | undefined, sp: { range?: string; from?: string; to?: string }) {
  const accounts = await scopedAdAccounts(user, companyId);
  const out = [];
  for (const a of accounts) {
    // Same anchoring as adsReport: manual accounts end at their last imported day.
    const last = a.source === "API" ? null : (await db.adMetric.findFirst({ where: { campaign: { accountId: a.id } }, orderBy: { date: "desc" }, select: { date: true } }))?.date;
    const today = a.source === "API" ? todayIn(a.timeZone) : (last ?? undefined);
    const r = resolveRange(sp, "28d", { today, lastComplete: a.source === "API" ? undefined : today });
    const hasData = !!(await db.adMetric.findFirst({ where: { campaign: { accountId: a.id }, level: "campaign", date: { gte: r.start, lte: r.end } }, select: { id: true } }));
    out.push({ account: a, range: r, totals: hasData ? await totals(a.id, r.start, r.end) : null, pacing: await budgetPacing(a), source: adSource(a) });
  }
  return out;
}

/** Budget alerts: month-to-date spend reaching 80% / 100% of the agreed monthly budget, once per threshold per month. */
export async function budgetAlerts() {
  const accounts = await db.adAccount.findMany({ where: { monthlyBudget: { not: null }, isActive: true, company: { archivedAt: null } }, include: { company: { select: { managerId: true, name: true } } } });
  let sent = 0;
  for (const a of accounts) {
    const p = await budgetPacing(a);
    if (p.pct == null) continue;
    // Spend thresholds hold even with stale data (spend only grows); the projection needs current data.
    const level = p.pct >= 1 ? 100 : p.pct >= 0.8 ? 80 : !p.stale && p.projectedPct != null && p.projectedPct >= 1.1 && p.daysElapsed >= 7 ? 1 : 0;
    if (!level) continue;
    const tag = `${p.month}:${level}`;
    // Already alerted at this (or a higher) threshold this month?
    if (a.budgetAlertMonth?.startsWith(p.month) && Number(a.budgetAlertMonth.split(":")[1]) >= level) continue;
    const admins = await db.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select: { id: true } });
    const ids = [...new Set([a.company.managerId, ...admins.map((x) => x.id)].filter((x): x is string => !!x))];
    const money = (n: number) => `${a.currency} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    const title = level === 1 ? `Projected to overspend: ${a.name}` : `${level}% of monthly ad budget spent: ${a.name}`;
    const body = level === 1 ? `On pace for ${money(p.projected ?? 0)} this month vs a budget of ${money(p.budget!)} (${a.company.name}).` : `${money(p.spend)} of ${money(p.budget!)} spent in ${p.month} (${a.company.name}).`;
    if (ids.length) await db.notification.createMany({ data: ids.map((userId) => ({ userId, companyId: a.companyId, type: "CAMPAIGN_ALERT" as const, title, body, link: `/ads?accountId=${a.id}` })) });
    await db.adAccount.update({ where: { id: a.id }, data: { budgetAlertMonth: tag } });
    sent++;
  }
  return { accounts: accounts.length, alerts: sent };
}
