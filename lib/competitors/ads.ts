import "server-only";
import type { AdPlatform, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { getCredentials } from "@/lib/services/integrations";
import { metaPaged } from "@/lib/meta/oauth";
import { singleFlight } from "@/lib/single-flight";
import { competitorScope, getCompetitor, managedCompetitor } from "./competitors";
import { topTerms } from "./domains";
import { PROVIDER, transparencyAds } from "./provider";
import { dataForSeoReady } from "@/lib/integrations/dataforseo";

/**
 * Competitor advertising research from PUBLIC sources only:
 *  - Meta Ad Library API (ads_archive). Commercial ads are only returned when they were delivered in the EU (Meta's
 *    rule); spend/impressions exist only for political & issue ads, as ranges published by Meta.
 *  - Google Ads Transparency Center data via DataForSEO's ads_search endpoint (Google has no official API). Google
 *    publishes no spend at all.
 * We never estimate competitor spend.
 */

export const LIBRARY_URL = (id: string) => `https://www.facebook.com/ads/library/?id=${encodeURIComponent(id)}`;
export const transparencyUrl = (c: { googleAdvertiserId: string | null; domain: string }) =>
  c.googleAdvertiserId ? `https://adstransparency.google.com/advertiser/${c.googleAdvertiserId}?region=anywhere` : `https://adstransparency.google.com/?region=anywhere&domain=${encodeURIComponent(c.domain)}`;
export const adLibrarySearchUrl = (c: { facebookPageId: string | null; facebookPageName: string | null; name: string; adCountries: string[] }) =>
  c.facebookPageId
    ? `https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=${c.adCountries[0] ?? "ALL"}&view_all_page_id=${c.facebookPageId}`
    : `https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=${c.adCountries[0] ?? "ALL"}&q=${encodeURIComponent(c.facebookPageName ?? c.name)}&search_type=keyword_unordered`;

/** Ad Library token: Settings → Integrations → Meta Ad Library, else META_AD_LIBRARY_TOKEN. */
export async function adLibraryToken() {
  const c = await getCredentials("meta_ad_library", null);
  return c?.accessToken || process.env.META_AD_LIBRARY_TOKEN || null;
}

type ArchivedAd = {
  id: string;
  ad_creation_time?: string;
  ad_creative_bodies?: string[];
  ad_creative_link_titles?: string[];
  ad_creative_link_descriptions?: string[];
  ad_creative_link_captions?: string[];
  ad_delivery_start_time?: string;
  ad_delivery_stop_time?: string;
  page_id?: string;
  page_name?: string;
  publisher_platforms?: string[];
  languages?: string[];
  eu_total_reach?: number;
  spend?: { lower_bound?: string; upper_bound?: string };
  impressions?: { lower_bound?: string; upper_bound?: string };
  currency?: string;
};
const FIELDS = "id,ad_creation_time,ad_creative_bodies,ad_creative_link_titles,ad_creative_link_descriptions,ad_creative_link_captions,ad_delivery_start_time,ad_delivery_stop_time,page_id,page_name,publisher_platforms,languages,eu_total_reach,spend,impressions,currency";
const bound = (v?: string) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const date = (v?: string | null) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const clean = (xs?: string[]) => [...new Set((xs ?? []).map((x) => x?.trim()).filter((x): x is string => !!x && !/^\{\{.*\}\}$/.test(x)))].slice(0, 10).map((x) => x.slice(0, 2000));

type Found = Omit<Prisma.CompetitorAdUncheckedCreateInput, "competitorId" | "platform" | "source" | "provider">;

async function metaAds(c: { facebookPageId: string | null; adSearchTerms: string | null; name: string; adCountries: string[] }): Promise<Found[]> {
  const token = await adLibraryToken();
  if (!token) throw badRequest("Meta Ad Library isn't configured. A Super Admin can add an Ad Library access token in Settings → Integrations (Meta Ad Library).");
  if (!c.facebookPageId && !c.adSearchTerms) throw badRequest("Add the competitor's Facebook Page ID (best) or Ad Library search terms first");
  const params: Record<string, string | number> = {
    ad_reached_countries: JSON.stringify(c.adCountries.length ? c.adCountries : ["ALL"]),
    ad_type: "ALL",
    ad_active_status: "ALL",
    fields: FIELDS,
    limit: 100,
  };
  if (c.facebookPageId) params.search_page_ids = JSON.stringify([c.facebookPageId]);
  else params.search_terms = c.adSearchTerms!.slice(0, 100);
  const rows = await metaPaged<ArchivedAd>(token, "/ads_archive", params, 500);
  const now = Date.now();
  return rows.map((a) => {
    const stop = date(a.ad_delivery_stop_time);
    return {
      externalId: a.id,
      advertiserName: a.page_name ?? null,
      advertiserId: a.page_id ?? null,
      bodies: clean(a.ad_creative_bodies),
      titles: clean(a.ad_creative_link_titles),
      descriptions: clean(a.ad_creative_link_descriptions),
      captions: clean(a.ad_creative_link_captions),
      libraryUrl: LIBRARY_URL(a.id), // public page — the API's ad_snapshot_url embeds our token and is never stored
      publisherPlatforms: a.publisher_platforms ?? [],
      languages: a.languages ?? [],
      startedAt: date(a.ad_delivery_start_time) ?? date(a.ad_creation_time),
      endedAt: stop,
      isActive: !stop || stop.getTime() > now,
      euReach: typeof a.eu_total_reach === "number" ? a.eu_total_reach : null,
      spendLower: bound(a.spend?.lower_bound),
      spendUpper: bound(a.spend?.upper_bound),
      impressionsLower: bound(a.impressions?.lower_bound),
      impressionsUpper: bound(a.impressions?.upper_bound),
      currency: a.currency ?? null,
    };
  });
}

async function googleAds(c: { googleAdvertiserId: string | null; domain: string }): Promise<Found[]> {
  if (!(await dataForSeoReady())) throw badRequest("Google Ads Transparency Center data comes through DataForSEO, which isn't configured. Use the Transparency Center link and record ads manually meanwhile.");
  const rows = await transparencyAds({ advertiserId: c.googleAdvertiserId, domain: c.googleAdvertiserId ? null : c.domain });
  return rows.map((r) => ({ externalId: r.externalId, advertiserName: r.advertiserName, advertiserId: r.advertiserId, format: r.format, libraryUrl: r.libraryUrl, previewUrl: r.previewUrl, startedAt: r.startedAt, endedAt: r.isActive ? null : r.lastShown, isActive: r.isActive, bodies: [], titles: [], descriptions: [], captions: [], publisherPlatforms: [], languages: [] }));
}

/** Upsert what a source returned. Returns how many ads are new since the last sync. */
async function store(competitorId: string, platform: AdPlatform, provider: string, found: Found[]) {
  const existing = new Set((await db.competitorAd.findMany({ where: { competitorId, platform }, select: { externalId: true } })).map((a) => a.externalId));
  let created = 0;
  const now = new Date();
  for (const f of found) {
    const data = { ...f, lastSeenAt: now, source: "API" as const, provider };
    await db.competitorAd.upsert({
      where: { competitorId_platform_externalId: { competitorId, platform, externalId: f.externalId } },
      create: { competitorId, platform, ...data, firstSeenAt: now },
      update: data, // team themes/notes are not touched
    });
    if (!existing.has(f.externalId)) created++;
  }
  return created;
}

export type AdSyncResult = { meta?: { found: number; new: number } | { error: string }; google?: { found: number; new: number } | { error: string } };

/** Pull public ads for one competitor from every configured source. Manager-triggered or by the daily job. */
export async function syncCompetitorAds(competitorId: string): Promise<AdSyncResult> {
  return singleFlight(`cads:${competitorId}`, async () => {
    const c = await db.competitor.findUnique({ where: { id: competitorId } });
    if (!c) throw notFound("Competitor");
    const out: AdSyncResult = {};
    const errors: string[] = [];
    if (c.facebookPageId || c.adSearchTerms) {
      try {
        const found = await metaAds(c);
        out.meta = { found: found.length, new: await store(c.id, "META", "Meta Ad Library", found) };
      } catch (e) {
        out.meta = { error: (e as Error).message };
        errors.push(`Meta: ${(e as Error).message}`);
      }
    }
    if (await dataForSeoReady()) {
      try {
        const found = await googleAds(c);
        out.google = { found: found.length, new: await store(c.id, "GOOGLE", `Google Ads Transparency Center (${PROVIDER})`, found) };
      } catch (e) {
        out.google = { error: (e as Error).message };
        errors.push(`Google: ${(e as Error).message}`);
      }
    }
    if (!out.meta && !out.google) return out; // no ad source set up — nothing ran, so don't record a sync
    await db.competitor.update({ where: { id: c.id }, data: { adsSyncedAt: new Date(), adsError: errors.join(" · ").slice(0, 500) || null } });
    return out;
  });
}

export async function syncCompetitorAdsNow(user: SessionUser, competitorId: string) {
  const c = await managedCompetitor(user, competitorId);
  const r = await syncCompetitorAds(c.id);
  if (!r.meta && !r.google) throw badRequest("No ad source is set up for this competitor: add its Facebook Page ID (Meta Ad Library) and/or configure DataForSEO for Google Ads Transparency Center data");
  await audit({ userId: user.id, action: "competitor.ads_sync", entityType: "Competitor", entityId: c.id, companyId: c.companyId, summary: `Synced public ads for ${c.name}` });
  return r;
}

export type AdFilters = { companyId?: string; competitorId?: string; platform?: string; status?: "active" | "inactive"; theme?: string; q?: string; take?: number; skip?: number };

export async function listAds(user: SessionUser, f: AdFilters) {
  const scope = await getScope(user);
  if (f.companyId) assertCompany(scope, f.companyId);
  const where: Prisma.CompetitorAdWhereInput = { competitor: competitorScope(scope, f.companyId) };
  const and: Prisma.CompetitorAdWhereInput[] = [];
  if (f.competitorId) and.push({ competitorId: f.competitorId });
  if (f.platform === "META" || f.platform === "GOOGLE") and.push({ platform: f.platform });
  if (f.status === "active") and.push({ isActive: true });
  if (f.status === "inactive") and.push({ isActive: false });
  if (f.theme) and.push({ themes: { has: f.theme } });
  const w = { ...where, AND: and };
  const include = { competitor: { select: { id: true, name: true, domain: true, companyId: true } } };
  const orderBy: Prisma.CompetitorAdOrderByWithRelationInput[] = [{ isActive: { sort: "desc", nulls: "last" } }, { startedAt: { sort: "desc", nulls: "last" } }, { firstSeenAt: "desc" }];
  const take = Math.min(f.take ?? 60, 200);
  if (f.q) {
    // Ad copy lives in text arrays — substring search runs over the (scoped) candidate set in memory.
    const q = f.q.replace(/\u0000/g, "").slice(0, 100).toLowerCase();
    const all = await db.competitorAd.findMany({ where: w, include, orderBy, take: 5000 });
    const hit = all.filter((a) => [...a.titles, ...a.bodies, ...a.descriptions, ...a.captions, a.advertiserName ?? "", a.notes ?? "", a.landingUrl ?? "", ...a.themes].some((s) => s.toLowerCase().includes(q)));
    return { items: hit.slice(f.skip ?? 0, (f.skip ?? 0) + take), total: hit.length };
  }
  const [items, total] = await Promise.all([db.competitorAd.findMany({ where: w, include, orderBy, take, skip: f.skip ?? 0 }), db.competitorAd.count({ where: w })]);
  return { items, total };
}

/** Messaging & creative analysis across a set of ads (one competitor or all of a company's competitors). */
export async function adInsights(user: SessionUser, f: { companyId?: string; competitorId?: string }) {
  const scope = await getScope(user);
  if (f.companyId) assertCompany(scope, f.companyId);
  const ads = await db.competitorAd.findMany({ where: { competitor: competitorScope(scope, f.companyId), ...(f.competitorId ? { competitorId: f.competitorId } : {}) }, select: { competitorId: true, platform: true, isActive: true, format: true, startedAt: true, endedAt: true, firstSeenAt: true, titles: true, bodies: true, descriptions: true, themes: true, publisherPlatforms: true, competitor: { select: { name: true, domain: true } } } });
  const now = Date.now();
  const byCompetitor = new Map<string, { name: string; active: number; inactive: number; meta: number; google: number; new30: number; longest: number | null }>();
  for (const a of ads) {
    const e = byCompetitor.get(a.competitorId) ?? { name: a.competitor.name, active: 0, inactive: 0, meta: 0, google: 0, new30: 0, longest: null };
    if (a.isActive) e.active++;
    else if (a.isActive === false) e.inactive++;
    if (a.platform === "META") e.meta++;
    else e.google++;
    const start = a.startedAt ?? a.firstSeenAt;
    if (now - start.getTime() <= 30 * 864e5) e.new30++;
    if (a.startedAt) {
      const days = Math.round(((a.endedAt?.getTime() ?? now) - a.startedAt.getTime()) / 864e5);
      e.longest = Math.max(e.longest ?? 0, days);
    }
    byCompetitor.set(a.competitorId, e);
  }
  const count = (vals: (string | null)[]) => {
    const m = new Map<string, number>();
    vals.filter((v): v is string => !!v).forEach((v) => m.set(v, (m.get(v) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ key, n }));
  };
  const brands = ads.flatMap((a) => [a.competitor.name, a.competitor.domain.split(".")[0]]);
  return {
    total: ads.length,
    withText: ads.filter((a) => a.titles.length || a.bodies.length).length,
    competitors: [...byCompetitor.entries()].map(([id, v]) => ({ id, ...v })),
    formats: count(ads.map((a) => a.format)),
    placements: count(ads.flatMap((a) => a.publisherPlatforms)),
    themes: count(ads.flatMap((a) => a.themes)),
    headlineTerms: topTerms(ads.flatMap((a) => a.titles), brands, 15),
    copyTerms: topTerms(ads.flatMap((a) => [...a.bodies, ...a.descriptions]), brands, 20),
  };
}

export type ManualAdInput = { platform: AdPlatform; title?: string | null; body?: string | null; landingUrl?: string | null; libraryUrl?: string | null; format?: string | null; startedAt?: Date | null; endedAt?: Date | null; isActive?: boolean | null; themes?: string[]; notes?: string | null };

/** An ad seen in the Ad Library / Transparency Center website (or anywhere public), recorded by hand. */
export async function addManualAd(user: SessionUser, competitorId: string, input: ManualAdInput) {
  const c = await getCompetitor(user, competitorId);
  if (!input.title?.trim() && !input.body?.trim() && !input.libraryUrl) throw badRequest("Add the ad's headline, text or its public library link");
  if (input.startedAt && input.endedAt && input.endedAt < input.startedAt) throw badRequest("The end date is before the start date");
  const ad = await db.competitorAd.create({
    data: {
      competitorId: c.id,
      platform: input.platform,
      externalId: `manual-${crypto.randomUUID()}`,
      advertiserName: c.name,
      titles: input.title?.trim() ? [input.title.trim()] : [],
      bodies: input.body?.trim() ? [input.body.trim()] : [],
      descriptions: [],
      captions: [],
      landingUrl: input.landingUrl ?? null,
      libraryUrl: input.libraryUrl ?? null,
      format: input.format ?? null,
      startedAt: input.startedAt ?? null,
      endedAt: input.endedAt ?? null,
      isActive: input.isActive ?? (input.endedAt ? false : null),
      publisherPlatforms: [],
      languages: [],
      themes: tags(input.themes),
      notes: input.notes ?? null,
      source: "MANUAL",
      provider: "Manual entry",
      createdById: user.id,
    },
  });
  await audit({ userId: user.id, action: "competitor.ad_manual", entityType: "CompetitorAd", entityId: ad.id, companyId: c.companyId, summary: `Recorded a ${input.platform === "META" ? "Meta" : "Google"} ad for ${c.name}` });
  return { id: ad.id };
}

const tags = (t?: string[]) => [...new Set((t ?? []).map((x) => x.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 15);

/** Team annotations (themes, notes, landing page) on any ad; content fields only on manual ads. */
export async function updateAd(user: SessionUser, adId: string, input: Partial<ManualAdInput>) {
  const ad = await db.competitorAd.findUnique({ where: { id: adId } });
  if (!ad) throw notFound("Ad");
  const c = await getCompetitor(user, ad.competitorId);
  const data: Prisma.CompetitorAdUpdateInput = {};
  if (input.themes !== undefined) data.themes = tags(input.themes);
  if (input.notes !== undefined) data.notes = input.notes;
  if (input.landingUrl !== undefined) data.landingUrl = input.landingUrl;
  const contentKeys = (["title", "body", "libraryUrl", "format", "startedAt", "endedAt", "isActive"] as const).filter((k) => input[k] !== undefined);
  if (contentKeys.length) {
    if (ad.source !== "MANUAL") throw badRequest("Ads from the Ad Library / Transparency Center are updated by sync — only themes, notes and landing page can be edited");
    if ((await getScope(user)).role === "MEMBER" && ad.createdById !== user.id) throw forbidden("Only a manager or the person who recorded it can change this ad");
    if (input.title !== undefined) data.titles = input.title?.trim() ? [input.title.trim()] : [];
    if (input.body !== undefined) data.bodies = input.body?.trim() ? [input.body.trim()] : [];
    if (input.libraryUrl !== undefined) data.libraryUrl = input.libraryUrl;
    if (input.format !== undefined) data.format = input.format;
    if (input.startedAt !== undefined) data.startedAt = input.startedAt;
    if (input.endedAt !== undefined) data.endedAt = input.endedAt;
    if (input.isActive !== undefined) data.isActive = input.isActive;
  }
  await db.competitorAd.update({ where: { id: adId }, data });
  await audit({ userId: user.id, action: "competitor.ad_update", entityType: "CompetitorAd", entityId: adId, companyId: c.companyId, summary: `Updated ad notes/themes for ${c.name}` });
  return { ok: true };
}

/** Manual ads can be removed by a manager or whoever recorded them; synced ads are kept as history. */
export async function deleteAd(user: SessionUser, adId: string) {
  const ad = await db.competitorAd.findUnique({ where: { id: adId } });
  if (!ad) throw notFound("Ad");
  const c = await getCompetitor(user, ad.competitorId);
  const scope = await getScope(user);
  if (ad.source !== "MANUAL") throw badRequest("Synced ads are kept as history");
  if (scope.role === "MEMBER" && ad.createdById !== user.id) throw forbidden("Only a manager or the person who recorded it can delete this ad");
  await db.competitorAd.delete({ where: { id: adId } });
  await audit({ userId: user.id, action: "competitor.ad_delete", entityType: "CompetitorAd", entityId: adId, companyId: c.companyId, summary: `Deleted a manually recorded ad of ${c.name}` });
  return { ok: true };
}

/** Daily job: refresh ads for active competitors with a source; notify the company manager about new ads. */
export async function competitorAdsJob() {
  const metaReady = !!(await adLibraryToken());
  const googleReady = await dataForSeoReady();
  if (!metaReady && !googleReady) return { skipped: "no ad source configured" };
  const due = await db.competitor.findMany({
    where: {
      isActive: true,
      company: { archivedAt: null },
      AND: [
        { OR: [{ adsSyncedAt: null }, { adsSyncedAt: { lt: new Date(Date.now() - 20 * 3600e3) } }] },
        googleReady ? {} : { OR: [{ facebookPageId: { not: null } }, { adSearchTerms: { not: null } }] },
      ],
    },
    include: { company: { select: { managerId: true } } },
    take: 50,
  });
  let synced = 0;
  let newAds = 0;
  for (const c of due) {
    try {
      const r = await syncCompetitorAds(c.id);
      synced++;
      const n = (r.meta && "new" in r.meta ? r.meta.new : 0) + (r.google && "new" in r.google ? r.google.new : 0);
      newAds += n;
      // First sync establishes the baseline — only later syncs announce "new" ads.
      if (n && c.adsSyncedAt && c.company.managerId) await db.notification.create({ data: { userId: c.company.managerId, companyId: c.companyId, type: "COMPETITOR_ALERT", title: `${c.name} launched ${n} new ad${n > 1 ? "s" : ""}`, body: "Seen in the public ad libraries", link: `/competitors/${c.id}?tab=ads` } });
    } catch {
      /* recorded on the competitor (adsError) */
    }
  }
  return { competitors: due.length, synced, newAds };
}
