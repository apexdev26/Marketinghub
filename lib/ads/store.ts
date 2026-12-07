import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { addDaysKey } from "@/lib/utils";

export const ADS_BACKFILL_DAYS = () => Number(process.env.ADS_BACKFILL_DAYS ?? 90);

/**
 * Window to (re)sync: the first sync backfills ADS_BACKFILL_DAYS; later syncs restart `overlap` days before the last
 * stored day (platforms revise recent days as conversions are attributed) and never reach before the backfill floor.
 */
export function adsSyncWindow(end: Date, lastStored: Date | null, overlap: number) {
  const floor = addDaysKey(end, -(ADS_BACKFILL_DAYS() - 1));
  if (!lastStored) return floor;
  const from = addDaysKey(lastStored < end ? lastStored : end, -overlap);
  return from < floor ? floor : from;
}

export async function lastStoredDay(accountId: string) {
  const r = await db.adMetric.findFirst({ where: { campaign: { accountId }, level: "campaign", source: "API" }, orderBy: { date: "desc" }, select: { date: true } });
  return r?.date ?? null;
}

type CampaignIn = { externalId: string; name: string; status?: string | null; objective?: string | null; channelType?: string | null; biddingStrategy?: string | null; dailyBudget?: number | null; lifetimeBudget?: number | null; startDate?: Date | null; endDate?: Date | null };

/** Upsert the platform's current campaign list; campaigns no longer returned are flagged `removed` (history kept). */
export async function upsertCampaigns(accountId: string, list: CampaignIn[]) {
  const ids = new Map<string, string>();
  for (const c of list) {
    const data = { name: c.name, status: c.status ?? null, objective: c.objective ?? null, channelType: c.channelType ?? null, biddingStrategy: c.biddingStrategy ?? null, dailyBudget: c.dailyBudget ?? null, lifetimeBudget: c.lifetimeBudget ?? null, startDate: c.startDate ?? null, endDate: c.endDate ?? null, removed: false };
    const row = await db.adCampaign.upsert({ where: { accountId_externalId: { accountId, externalId: c.externalId } }, create: { accountId, externalId: c.externalId, ...data }, update: data, select: { id: true } });
    ids.set(c.externalId, row.id);
  }
  const existing = await db.adCampaign.findMany({ where: { accountId, removed: false }, select: { id: true } });
  await flagRemoved((where) => db.adCampaign.updateMany({ where, data: { removed: true } }), existing.map((e) => e.id), new Set(ids.values()));
  return ids;
}

/**
 * Flag rows that the platform no longer returned. The diff is computed here and updated in chunks, so accounts with tens
 * of thousands of keywords never hit the database's bind-parameter limit (a `notIn` list would).
 */
async function flagRemoved(update: (where: { id: { in: string[] } }) => Promise<unknown>, existing: string[], keep: Set<string>) {
  const gone = existing.filter((id) => !keep.has(id));
  for (let i = 0; i < gone.length; i += 5000) await update({ id: { in: gone.slice(i, i + 5000) } });
}

/** Serialise writers of one account's metrics across processes (two app instances syncing the same account). */
export const lockAccount = (tx: Prisma.TransactionClient, accountId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ads:${accountId}`}))`;

/** A sync that hit a paging cap must not store a partial set as if it were complete. */
export class TooMuchData extends Error {
  constructor(what: string, max: number) {
    super(`${what} returned more than ${max.toLocaleString("en")} rows — the sync was stopped so partial data isn't stored. Lower ADS_BACKFILL_DAYS or contact support.`);
  }
}

/** Split [start, end] into windows of `days` (inclusive), so large accounts are fetched in bounded pages. */
export function dateChunks(start: Date, end: Date, days = 30) {
  const out: [Date, Date][] = [];
  for (let s = start; s <= end; s = addDaysKey(s, days)) {
    const e = addDaysKey(s, days - 1);
    out.push([s, e < end ? e : end]);
  }
  return out;
}

/** Campaign referenced by metrics but not in the current list (archived/deleted) — keep its spend, flagged removed. */
export async function ensureCampaign(ids: Map<string, string>, accountId: string, externalId: string, name: string | undefined) {
  let id = ids.get(externalId);
  if (!id) {
    const row = await db.adCampaign.upsert({ where: { accountId_externalId: { accountId, externalId } }, create: { accountId, externalId, name: name ?? `Campaign ${externalId}`, removed: true }, update: {}, select: { id: true } });
    id = row.id;
    ids.set(externalId, id);
  }
  return id;
}

/** Replace child entities (ad groups / ads / keywords) of the account's campaigns; missing ones are flagged removed. */
export async function upsertChildren(kind: "adGroup" | "ad" | "adKeyword", accountId: string, rows: ({ campaignId: string; externalId: string } & Record<string, unknown>)[]) {
  const t = db[kind] as unknown as { upsert(a: unknown): Promise<{ id: string }>; updateMany(a: unknown): Promise<unknown>; findMany(a: unknown): Promise<{ id: string }[]> };
  const keep = new Set<string>();
  for (const r of rows) {
    const { campaignId, externalId, ...rest } = r;
    const where =
      kind === "adKeyword"
        ? { campaignId_adGroupExternalId_externalId: { campaignId, adGroupExternalId: rest.adGroupExternalId as string, externalId } }
        : { campaignId_externalId: { campaignId, externalId } };
    const row = await t.upsert({ where, create: { campaignId, externalId, ...rest, removed: false }, update: { ...rest, removed: false } });
    keep.add(row.id);
  }
  const existing = await t.findMany({ where: { campaign: { accountId }, removed: false }, select: { id: true } });
  await flagRemoved((where) => t.updateMany({ where, data: { removed: true } }), existing.map((e) => e.id), keep);
}

export type MetricRow = {
  campaignId: string;
  date: Date;
  level: "campaign" | "adgroup" | "ad" | "keyword";
  entityId: string;
  spend: number;
  impressions: number;
  clicks: number;
  reach?: number | null;
  linkClicks?: number | null;
  leads?: number | null;
  conversions?: number | null;
  conversionValue?: number | null;
  videoViews?: number | null;
};

/** Re-syncing a window replaces the API rows in it entirely (in a transaction, chunked under parameter limits). */
export async function replaceMetrics(accountId: string, start: Date, end: Date, rows: MetricRow[]) {
  // A platform can return several rows for the same key (e.g. the same keyword under two match types); sum them.
  const merged = new Map<string, MetricRow>();
  for (const r of rows) {
    const k = `${r.campaignId}|${r.date.toISOString()}|${r.level}|${r.entityId}`;
    const m = merged.get(k);
    if (!m) merged.set(k, { ...r });
    else {
      m.spend += r.spend;
      m.impressions += r.impressions;
      m.clicks += r.clicks;
      for (const f of ["linkClicks", "leads", "conversions", "conversionValue", "videoViews"] as const) if (r[f] != null) m[f] = (m[f] ?? 0) + r[f]!;
      m.reach = null; // reach isn't additive
    }
  }
  const data = [...merged.values()].map((r) => ({ ...r, spend: new Prisma.Decimal(r.spend.toFixed(2)), conversionValue: r.conversionValue == null ? null : new Prisma.Decimal(r.conversionValue.toFixed(2)), source: "API" as const }));
  await db.$transaction(async (tx) => {
    await lockAccount(tx, accountId);
    await tx.adMetric.deleteMany({ where: { campaign: { accountId }, source: "API", date: { gte: start, lte: end } } });
    for (let i = 0; i < data.length; i += 2000) await tx.adMetric.createMany({ data: data.slice(i, i + 2000), skipDuplicates: true });
  }, { timeout: 120_000 });
  return data.length;
}

export async function finishSync(accountId: string, start: Date, data: Prisma.AdAccountUpdateInput = {}) {
  // Days without delivery return no rows, so coverage is "the earliest day we have asked the platform about".
  const acc = await db.adAccount.findUnique({ where: { id: accountId }, select: { syncedFrom: true } });
  const syncedFrom = acc?.syncedFrom && acc.syncedFrom < start ? acc.syncedFrom : start;
  await db.adAccount.update({ where: { id: accountId }, data: { ...data, lastSyncedAt: new Date(), syncedFrom, lastError: null } });
}
