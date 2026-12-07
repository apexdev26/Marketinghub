import "server-only";
import { db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { badRequest } from "@/lib/errors";
import { addDaysKey } from "@/lib/utils";
import { singleFlight } from "@/lib/single-flight";
import { todayIn } from "@/lib/google/ranges";
import { MetaError, markMetaExpired, metaFetch, metaPaged, withUserToken } from "./oauth";
import { mapPageInsights, mapPost, mapPostInsights, type InsightSeries, type PageDay, type RawPost } from "./mappers";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const INITIAL_DAYS = Number(process.env.META_BACKFILL_DAYS ?? 90);

type RawPage = { id: string; name: string; category?: string; link?: string; tasks?: string[]; followers_count?: number; fan_count?: number; picture?: { data?: { url?: string } }; instagram_business_account?: { id: string; username?: string } };
const PAGE_FIELDS = "id,name,category,link,tasks,followers_count,fan_count,picture{url},instagram_business_account{id,username}";

/** Pages this Meta login manages, tagged with the Business Portfolio that owns (or has client access to) them. */
export async function discoverPages(integrationId: string) {
  return withUserToken(integrationId, async (token) => {
    const pages = await metaPaged<RawPage>(token, "/me/accounts", { fields: PAGE_FIELDS, limit: 100 }, 2000);
    const owner = new Map<string, { id: string; name: string }>();
    const businesses = await metaPaged<{ id: string; name: string }>(token, "/me/businesses", { fields: "id,name", limit: 100 }, 200).catch(() => []);
    for (const b of businesses) {
      for (const edge of ["owned_pages", "client_pages"]) {
        const ps = await metaPaged<{ id: string }>(token, `/${b.id}/${edge}`, { fields: "id", limit: 200 }, 5000).catch(() => []);
        for (const p of ps) if (!owner.has(p.id)) owner.set(p.id, b);
      }
    }
    return pages.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category ?? null,
      link: p.link ?? null,
      tasks: p.tasks ?? [],
      followers: p.followers_count ?? p.fan_count ?? null,
      picture: p.picture?.data?.url ?? null,
      business: owner.get(p.id) ?? null,
      instagram: p.instagram_business_account ?? null,
    }));
  });
}

/** Link a page: fetch its Page access token server-side (never sent to the browser) and store it encrypted. */
export async function linkPage(integrationId: string, companyId: string, pageId: string) {
  const available = await discoverPages(integrationId);
  const page = available.find((p) => p.id === pageId);
  if (!page) throw badRequest("That page isn't accessible with this Meta connection");
  const full = await withUserToken(integrationId, (token) => metaFetch<RawPage & { access_token?: string }>(token, `/${pageId}`, { params: { fields: `${PAGE_FIELDS},access_token` } }));
  if (!full.access_token) throw badRequest("Meta did not return a Page token — the connected login needs a role on this page");
  const data = {
    integrationId,
    name: page.name,
    url: page.link,
    category: page.category,
    pictureUrl: page.picture,
    businessId: page.business?.id ?? null,
    businessName: page.business?.name ?? null,
    followers: page.followers,
    pageTasks: page.tasks,
    pageToken: encrypt(full.access_token),
    isActive: true,
    source: "API" as const,
    lastError: null,
  };
  const acc = await db.socialAccount.upsert({
    where: { companyId_platform_externalId: { companyId, platform: "FACEBOOK", externalId: pageId } },
    create: { companyId, platform: "FACEBOOK", externalId: pageId, ...data },
    update: data,
  });
  return { id: acc.id, label: page.name };
}

// ───────────── sync ─────────────

/** Candidate metric names per column, newest first. Meta has renamed/retired several Page metrics; the first one the
 *  API accepts is used, and columns with no accepted metric stay empty (listed as unavailable — never estimated). */
const PAGE_METRICS: [keyof PageDay, string[]][] = [
  ["impressions", ["page_media_view", "page_impressions"]],
  ["reach", ["page_total_media_view_unique", "page_impressions_unique"]],
  ["engagement", ["page_post_engagements"]],
  ["followers", ["page_follows", "page_fans"]],
  ["newFollowers", ["page_daily_follows_unique", "page_fan_adds_unique"]],
  ["pageViews", ["page_views_total"]],
  ["videoViews", ["page_video_views"]],
];
const POST_METRICS: ["reach" | "impressions" | "clicks" | "videoViews", string[]][] = [
  ["reach", ["post_total_media_view_unique", "post_impressions_unique"]],
  ["impressions", ["post_media_view", "post_impressions"]],
  ["clicks", ["post_clicks"]],
  ["videoViews", ["post_video_views"]],
];

/** Last complete reporting day for Page insights (Meta reports Page days in Pacific time). */
export const lastCompletePageDay = () => addDaysKey(todayIn("America/Los_Angeles"), -1);

async function pageInsightsChunk(token: string, pageId: string, metric: string, since: Date, until: Date) {
  // `until` one day past what we need: Meta keys day values by their end time, so `until = end + 1` can cut off the
  // value for `end` itself. Values outside [start, end] are dropped by the caller.
  const r = await metaFetch<{ data?: InsightSeries[] }>(token, `/${pageId}/insights`, { params: { metric, period: "day", since: ymd(since), until: ymd(addDaysKey(until, 2)) } });
  return r.data ?? [];
}

export const syncFacebookPage = (accountId: string) => singleFlight(`social:${accountId}`, () => syncFacebookPageNow(accountId));

async function syncFacebookPageNow(accountId: string) {
  const acc = await db.socialAccount.findUnique({ where: { id: accountId } });
  if (!acc || acc.platform !== "FACEBOOK" || !acc.integrationId || !acc.pageToken || !acc.externalId || !acc.isActive) return { skipped: "not connected" };
  const token = decrypt(acc.pageToken);
  const pageId = acc.externalId;
  const end = lastCompletePageDay();
  const lastRow = await db.socialMetric.findFirst({ where: { accountId, source: "API" }, orderBy: { date: "desc" }, select: { date: true } });
  const floor = addDaysKey(end, -(INITIAL_DAYS - 1));
  let start = lastRow ? addDaysKey(lastRow.date < end ? lastRow.date : end, -3) : floor; // Meta revises the last days
  if (start < floor) start = floor;
  try {
    const page = await metaFetch<RawPage>(token, `/${pageId}`, { params: { fields: "id,name,link,category,followers_count,fan_count,picture{url}" } });

    // Page insights, one metric at a time so a retired metric can't fail the whole sync; ≤90-day chunks.
    const series: InsightSeries[] = [];
    const field: Record<string, keyof PageDay> = {};
    const unavailable: string[] = [];
    for (const [col, candidates] of PAGE_METRICS) {
      let ok = false;
      for (const m of candidates) {
        try {
          for (let s = start; s <= end; s = addDaysKey(s, 90)) {
            const e = addDaysKey(s, 89) < end ? addDaysKey(s, 89) : end;
            series.push(...(await pageInsightsChunk(token, pageId, m, s, e)));
          }
          field[m] = col;
          ok = true;
          break;
        } catch (err) {
          if (err instanceof MetaError && err.invalidParam) continue;
          throw err;
        }
      }
      if (!ok) unavailable.push(col);
    }
    const days = mapPageInsights(series, field);
    for (const [day, row] of days) {
      const date = new Date(`${day}T00:00:00.000Z`);
      if (date < start || date > end) continue;
      const values = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
      await db.socialMetric.upsert({ where: { accountId_date: { accountId, date } }, create: { accountId, date, ...values, source: "API" }, update: { ...values, source: "API" } });
    }

    const posts = await syncPagePosts(token, acc.id, acc.companyId, pageId, addDaysKey(end, -(INITIAL_DAYS - 1)));
    const first = await db.socialMetric.findFirst({ where: { accountId, source: "API" }, orderBy: { date: "asc" }, select: { date: true } });
    await db.socialAccount.update({
      where: { id: accountId },
      data: { name: page.name, url: page.link ?? acc.url, category: page.category ?? acc.category, pictureUrl: page.picture?.data?.url ?? acc.pictureUrl, followers: page.followers_count ?? page.fan_count ?? acc.followers, unavailableMetrics: unavailable, lastSyncedAt: new Date(), syncedFrom: first?.date ?? start, lastError: null },
    });
    return { days: days.size, posts, unavailable };
  } catch (e) {
    const msg = e instanceof MetaError && e.tokenInvalid ? "Meta rejected the Page token (access revoked or password changed) — reconnect Meta and re-link the page." : (e as Error).message;
    await db.socialAccount.update({ where: { id: accountId }, data: { lastError: msg.slice(0, 500) } });
    if (e instanceof MetaError && e.tokenInvalid && acc.integrationId) await markMetaExpired(acc.integrationId, msg);
    throw e;
  }
}

/** Published posts since `since`: our own posts get fresh metrics; posts made elsewhere are imported (origin IMPORTED). */
async function syncPagePosts(token: string, accountId: string, companyId: string, pageId: string, since: Date) {
  const raw = await metaPaged<RawPost>(token, `/${pageId}/published_posts`, { fields: "id,message,created_time,permalink_url,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),attachments{media_type}", since: ymd(since), limit: 50 }, 500);
  // Resolve post metric names once, then fetch them together per post. Some posts (shared posts, cover photos) reject
  // every insight with #100, so a metric counts as retired only after several different posts reject it.
  const field: Record<string, "reach" | "impressions" | "clicks" | "videoViews"> = {};
  const probes = raw.slice(0, 5);
  for (const [col, candidates] of POST_METRICS) {
    found: for (const m of candidates) {
      for (const probe of probes) {
        try {
          await metaFetch(token, `/${probe.id}/insights`, { params: { metric: m, period: "lifetime" } });
          field[m] = col;
          break found;
        } catch (err) {
          if (!(err instanceof MetaError && err.invalidParam)) throw err;
        }
      }
    }
  }
  const names = Object.keys(field);
  let n = 0;
  for (const p of raw) {
    const m = mapPost(p);
    let ins: ReturnType<typeof mapPostInsights> = {};
    let insightsFetched = false;
    if (names.length && n < 200) {
      try {
        const r = await metaFetch<{ data?: InsightSeries[] }>(token, `/${p.id}/insights`, { params: { metric: names.join(","), period: "lifetime" } });
        ins = mapPostInsights(r.data ?? [], field);
        insightsFetched = true;
      } catch (err) {
        if (!(err instanceof MetaError && err.invalidParam)) throw err; // e.g. shared/cover-photo posts have no insights
      }
    }
    // metricsAt says when reach/impressions/clicks were last refreshed — not bumped when only reactions were.
    const metrics = { reactions: m.reactions, comments: m.comments, shares: m.shares, ...ins, metricsSource: "API" as const, ...(insightsFetched ? { metricsAt: new Date() } : {}) };
    const existing = await db.socialPost.findUnique({ where: { accountId_externalId: { accountId, externalId: m.externalId } }, select: { id: true } });
    if (existing) await db.socialPost.update({ where: { id: existing.id }, data: { ...metrics, permalink: m.permalink ?? undefined } });
    else await db.socialPost.create({ data: { accountId, companyId, origin: "IMPORTED", status: "PUBLISHED", externalId: m.externalId, caption: m.caption, publishedAt: m.publishedAt, permalink: m.permalink, ...metrics, metricsAt: new Date() } });
    n++;
  }
  return n;
}
