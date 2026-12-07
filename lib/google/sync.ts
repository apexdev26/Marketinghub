import "server-only";
import { db } from "@/lib/db";
import { addDaysKey, todayKey } from "@/lib/utils";
import { ga4Property, ga4RunReport, gbpLocation, gbpReviews, gscQuery, gscSitemaps } from "./clients";
import { todayIn } from "./ranges";
import { mapGa4Rows, mapGbpLocation, mapGbpReview, mapGscRows } from "./mappers";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const INITIAL_DAYS = Number(process.env.GOOGLE_BACKFILL_DAYS ?? 90);

async function replaceRange<T extends { date: Date }>(table: "analyticsMetric" | "searchPerformance", where: Record<string, unknown>, rows: T[]) {
  // Re-syncing a window replaces it entirely (Google revises recent days), in chunks to stay under parameter limits.
  const t = db[table] as unknown as { deleteMany(a: unknown): Promise<unknown>; createMany(a: unknown): Promise<unknown> };
  await t.deleteMany({ where });
  for (let i = 0; i < rows.length; i += 2000) await t.createMany({ data: rows.slice(i, i + 2000), skipDuplicates: true });
}

/**
 * Window to (re)sync: first sync backfills INITIAL_DAYS; later syncs restart `overlap` days before the last stored day
 * (so a failed/expired period is filled in automatically), and never go further back than the backfill window.
 */
function syncWindow(end: Date, lastStored: Date | null, overlap: number) {
  const floor = addDaysKey(end, -INITIAL_DAYS); // INITIAL_DAYS complete days + the current one
  if (!lastStored) return floor;
  const from = addDaysKey(lastStored < end ? lastStored : end, -overlap);
  return from < floor ? floor : from;
}

/** GA4: daily totals + channel / landing page / country / device breakdowns (dates in the property's time zone). */
export async function syncGa4(accountId: string) {
  const acc = await db.analyticsAccount.findUnique({ where: { id: accountId } });
  if (!acc?.integrationId || !acc.isActive) return { skipped: "not connected" };
  let timeZone = acc.timeZone;
  if (!timeZone) {
    timeZone = (await ga4Property(acc.integrationId, acc.propertyId).catch(() => null))?.timeZone ?? null;
    if (timeZone) await db.analyticsAccount.update({ where: { id: accountId }, data: { timeZone } });
  }
  const end = todayIn(timeZone);
  const last = await db.analyticsMetric.findFirst({ where: { accountId, dimension: "total" }, orderBy: { date: "desc" }, select: { date: true } });
  const start = syncWindow(end, last?.date ?? null, 3); // GA4 revises the last ~48h
  const range = { startDate: ymd(start), endDate: ymd(end) };
  try {
    const sets: [string, string | null, number | undefined][] = [
      ["total", null, undefined],
      ["channel", "sessionDefaultChannelGroup", undefined],
      ["page", "landingPage", 50],
      ["country", "country", 25],
      ["device", "deviceCategory", undefined],
    ];
    let rows = 0;
    for (const [dim, gaDim, top] of sets) {
      const r = await ga4RunReport(acc.integrationId, acc.propertyId, { ...range, dimensions: gaDim ? ["date", gaDim] : ["date"], orderBySessions: !!top });
      const mapped = mapGa4Rows(r.rows ?? [], dim, top, r.metricNames).map((m) => ({ ...m, accountId }));
      await replaceRange("analyticsMetric", { accountId, dimension: dim, date: { gte: start, lte: end } }, mapped);
      rows += mapped.length;
    }
    const first = await db.analyticsMetric.findFirst({ where: { accountId, dimension: "total" }, orderBy: { date: "asc" }, select: { date: true } });
    await db.analyticsAccount.update({ where: { id: accountId }, data: { lastSyncedAt: new Date(), syncedFrom: first?.date ?? start, lastError: null } });
    return { rows, from: range.startDate };
  } catch (e) {
    await db.analyticsAccount.update({ where: { id: accountId }, data: { lastError: (e as Error).message.slice(0, 500) } });
    throw e;
  }
}

/** Search Console: daily totals + query / page / country / device / search-appearance breakdowns, and sitemaps. */
export async function syncGsc(accountId: string) {
  const acc = await db.searchConsoleAccount.findUnique({ where: { id: accountId } });
  if (!acc?.integrationId || !acc.isActive) return { skipped: "not connected" };
  const end = addDaysKey(todayKey(), -1);
  const last = await db.searchPerformance.findFirst({ where: { accountId, query: "", page: "", country: "", device: "", appearance: "" }, orderBy: { date: "desc" }, select: { date: true } });
  const start = syncWindow(end, last?.date ?? null, 6); // GSC data lags 2–3 days and is revised
  const range = { startDate: ymd(start), endDate: ymd(end) };
  const ROW_CAP = 100_000;
  let truncated = false;
  // Paged fetch for one date window (25k rows per request, up to ROW_CAP).
  const fetchAll = async (startDate: string, endDate: string, dims: string[], b: Parameters<typeof mapGscRows>[1]) => {
    const out: ReturnType<typeof mapGscRows> = [];
    for (let startRow = 0; startRow < ROW_CAP; startRow += 25_000) {
      const r = await gscQuery(acc.integrationId!, acc.siteUrl, { startDate, endDate, dimensions: dims, startRow });
      out.push(...mapGscRows(r.rows ?? [], b));
      if ((r.rows?.length ?? 0) < 25_000) return out;
    }
    truncated = true;
    return out;
  };
  try {
    const sets: ["" | "query" | "page" | "country" | "device" | "appearance", string | null][] = [
      ["", null],
      ["query", "query"],
      ["page", "page"],
      ["country", "country"],
      ["device", "device"],
      ["appearance", "searchAppearance"],
    ];
    let rows = 0;
    for (const [b, dim] of sets) {
      let all: ReturnType<typeof mapGscRows> = [];
      try {
        if (b === "query" || b === "page") {
          // One request per day: a multi-day request is ranked by clicks across all days and would drop each day's long tail.
          for (let d = start; d <= end; d = addDaysKey(d, 1)) all.push(...(await fetchAll(ymd(d), ymd(d), ["date", dim!], b)));
        } else all = await fetchAll(range.startDate, range.endDate, dim ? ["date", dim] : ["date"], b);
      } catch (e) {
        if (b === "appearance") continue; // not every property supports this breakdown — skip, never fabricate
        throw e;
      }
      const where = { accountId, date: { gte: start, lte: end }, query: b === "query" ? { not: "" } : "", page: b === "page" ? { not: "" } : "", country: b === "country" ? { not: "" } : "", device: b === "device" ? { not: "" } : "", appearance: b === "appearance" ? { not: "" } : "" };
      await replaceRange("searchPerformance", where, all.map((r) => ({ ...r, accountId })));
      rows += all.length;
    }
    const sm = await gscSitemaps(acc.integrationId, acc.siteUrl).catch(() => null);
    const first = await db.searchPerformance.findFirst({ where: { accountId, query: "", page: "", country: "", device: "", appearance: "" }, orderBy: { date: "asc" }, select: { date: true } });
    await db.searchConsoleAccount.update({ where: { id: accountId }, data: { lastSyncedAt: new Date(), syncedFrom: first?.date ?? start, truncated, lastError: null, ...(sm ? { sitemaps: JSON.parse(JSON.stringify(sm.sitemap ?? [])) } : {}) } });
    return { rows, from: range.startDate };
  } catch (e) {
    await db.searchConsoleAccount.update({ where: { id: accountId }, data: { lastError: (e as Error).message.slice(0, 500) } });
    throw e;
  }
}

/** Business Profile: location info + all reviews (new / negative review notifications after the first sync). */
export async function syncGbp(profileId: string) {
  const p = await db.businessProfile.findUnique({ where: { id: profileId }, include: { company: { select: { managerId: true, name: true } } } });
  if (!p?.integrationId || !p.externalId || !p.isActive) return { skipped: "not connected" };
  const firstSync = !p.lastSyncedAt;
  try {
    const loc = mapGbpLocation(await gbpLocation(p.integrationId, p.externalId));
    let pageToken: string | undefined;
    let avg: number | undefined;
    let total: number | undefined;
    const fresh: { id: string; rating: number; reviewer: string | null }[] = [];
    let seen = 0;
    const seenIds = new Set<string>();
    do {
      const r = await gbpReviews(p.integrationId, p.externalId, pageToken);
      avg ??= r.averageRating;
      total ??= r.totalReviewCount;
      for (const raw of r.reviews ?? []) {
        const m = mapGbpReview(raw);
        if (m.externalId) seenIds.add(m.externalId);
        if (!m.externalId || !m.rating) continue;
        const existing = await db.review.findUnique({ where: { profileId_externalId: { profileId, externalId: m.externalId } }, select: { id: true } });
        const row = await db.review.upsert({ where: { profileId_externalId: { profileId, externalId: m.externalId } }, create: { ...m, profileId }, update: m });
        if (!existing) fresh.push({ id: row.id, rating: m.rating, reviewer: m.reviewerName });
        seen++;
      }
      pageToken = r.nextPageToken;
    } while (pageToken && seen < 20_000);
    // Reviews removed on Google (by the reviewer or by Google) disappear here too — but only after a COMPLETE listing.
    let removed = 0;
    if (!pageToken) {
      const del = await db.review.deleteMany({ where: { profileId, source: "API", externalId: { notIn: [...seenIds] } } });
      removed = del.count;
    }
    await db.businessProfile.update({ where: { id: profileId }, data: { ...loc, hours: loc.hours ?? undefined, averageRating: avg ?? null, totalReviews: total ?? null, lastSyncedAt: new Date(), lastError: null } });

    if (!firstSync && fresh.length) {
      const managers = await db.user.findMany({ where: { isActive: true, OR: [{ id: p.company.managerId ?? "" }, { role: "MANAGER", companyMemberships: { some: { companyId: p.companyId } } }] }, select: { id: true } });
      const ids = managers.map((m) => m.id);
      const negative = fresh.filter((f) => f.rating <= 2);
      if (ids.length) {
        await db.notification.createMany({
          data: [
            ...ids.map((userId) => ({ userId, companyId: p.companyId, type: "REVIEW_NEW" as const, title: `${fresh.length} new Google review(s) — ${p.name}`, body: fresh.slice(0, 3).map((f) => `${"★".repeat(f.rating)} ${f.reviewer ?? ""}`).join(" · "), link: `/google/business?tab=reviews&profileId=${profileId}&answered=no` })),
            ...(negative.length ? ids.map((userId) => ({ userId, companyId: p.companyId, type: "REVIEW_NEGATIVE" as const, title: `${negative.length} negative review(s) need attention — ${p.name}`, body: "Respond quickly: low ratings are visible to every searcher.", link: `/google/business?tab=reviews&profileId=${profileId}&rating=1,2` })) : []),
          ],
        });
      }
    }
    return { reviews: seen, new: fresh.length, removed };
  } catch (e) {
    await db.businessProfile.update({ where: { id: profileId }, data: { lastError: (e as Error).message.slice(0, 500) } });
    throw e;
  }
}
