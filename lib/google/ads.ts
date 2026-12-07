import "server-only";
import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { singleFlight } from "@/lib/single-flight";
import { adsSyncWindow, dateChunks, ensureCampaign, finishSync, lastStoredDay, lockAccount, replaceMetrics, TooMuchData, upsertCampaigns, upsertChildren, type MetricRow } from "@/lib/ads/store";
import { formatCustomerId, mapGadsMetrics, micros, normalizeCustomerId, type GadsMetrics } from "@/lib/ads/mappers";
import { Prisma } from "@prisma/client";
import { googleFetch } from "./oauth";
import { G } from "./endpoints";
import { todayIn } from "./ranges";

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export const googleAdsReady = () => !!process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
function devToken() {
  const t = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  if (!t) throw badRequest("Google Ads needs a developer token: set GOOGLE_ADS_DEVELOPER_TOKEN (from your Google Ads manager account → API Center).");
  return t;
}
const headers = (loginCustomerId?: string | null) => ({ "developer-token": devToken(), ...(loginCustomerId ? { "login-customer-id": normalizeCustomerId(loginCustomerId) } : {}) });

type Row = Record<string, Record<string, unknown> | undefined> & { metrics?: GadsMetrics; segments?: { date?: string; searchTermMatchType?: string } };

/** GAQL search with paging. */
export async function gaql(integrationId: string, customerId: string, loginCustomerId: string | null, query: string, max = 200_000) {
  const out: Row[] = [];
  let pageToken: string | undefined;
  do {
    const r = await googleFetch<{ results?: Row[]; nextPageToken?: string }>(integrationId, `${G.ads}/customers/${normalizeCustomerId(customerId)}/googleAds:search`, { body: { query, ...(pageToken ? { pageToken } : {}) }, headers: headers(loginCustomerId) });
    out.push(...(r.results ?? []));
    pageToken = r.nextPageToken;
    if (pageToken && out.length >= max) throw new TooMuchData("A Google Ads report", max);
  } while (pageToken);
  return out;
}

type Customer = { id: string; name: string; currency: string; timeZone: string | null; loginCustomerId: string | null; manager: string | null };

/** Every client account this Google login can reach: directly accessible customers plus clients of manager (MCC) accounts. */
export async function discoverGoogleAdsAccounts(integrationId: string) {
  const r = await googleFetch<{ resourceNames?: string[] }>(integrationId, `${G.ads}/customers:listAccessibleCustomers`, { headers: headers() });
  const found = new Map<string, Customer>();
  for (const rn of r.resourceNames ?? []) {
    const id = rn.replace("customers/", "");
    let info: Row | undefined;
    try {
      info = (await gaql(integrationId, id, id, "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager, customer.status FROM customer LIMIT 1"))[0];
    } catch {
      continue; // e.g. cancelled or not yet enabled accounts
    }
    const c = info?.customer as { id?: string; descriptiveName?: string; currencyCode?: string; timeZone?: string; manager?: boolean; status?: string } | undefined;
    if (!c) continue;
    if (!c.manager) {
      if (c.status === "ENABLED" || !c.status) found.set(id, { id, name: c.descriptiveName ?? id, currency: c.currencyCode ?? "USD", timeZone: c.timeZone ?? null, loginCustomerId: null, manager: null });
      continue;
    }
    const clients = await gaql(integrationId, id, id, "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.manager = FALSE AND customer_client.level <= 3").catch(() => []);
    for (const row of clients) {
      const cc = row.customerClient as { id?: string; descriptiveName?: string; currencyCode?: string; timeZone?: string; status?: string } | undefined;
      if (!cc?.id || (cc.status && cc.status !== "ENABLED") || found.has(cc.id)) continue;
      found.set(cc.id, { id: cc.id, name: cc.descriptiveName ?? cc.id, currency: cc.currencyCode ?? "USD", timeZone: cc.timeZone ?? null, loginCustomerId: id, manager: c.descriptiveName ?? formatCustomerId(id) });
    }
  }
  return [...found.values()];
}

export async function linkGoogleAdsAccount(integrationId: string, companyId: string, customerId: string) {
  const c = (await discoverGoogleAdsAccounts(integrationId)).find((x) => x.id === normalizeCustomerId(customerId));
  if (!c) throw badRequest("That Google Ads account isn't accessible with this Google connection");
  const data = { integrationId, name: c.name, currency: c.currency, timeZone: c.timeZone, loginCustomerId: c.loginCustomerId, isActive: true, source: "API" as const, lastError: null };
  const acc = await db.adAccount.upsert({ where: { companyId_platform_externalId: { companyId, platform: "GOOGLE", externalId: c.id } }, create: { companyId, platform: "GOOGLE", externalId: c.id, ...data }, update: data });
  return { id: acc.id, label: c.name };
}

const s = (v: unknown) => (v == null ? undefined : String(v));
const get = (row: Row, path: string) => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), row);

/** Campaigns, ad groups, ads, keywords (with Quality Score), daily metrics per level and the search terms report. */
export const syncGoogleAdsAccount = (accountId: string) => singleFlight(`ads:${accountId}`, () => syncGoogleAdsAccountNow(accountId));

async function syncGoogleAdsAccountNow(accountId: string) {
  const acc = await db.adAccount.findUnique({ where: { id: accountId } });
  if (!acc || acc.platform !== "GOOGLE" || !acc.integrationId || !acc.isActive) return { skipped: "not connected" };
  const integ = acc.integrationId;
  const q = (query: string) => gaql(integ, acc.externalId, acc.loginCustomerId, query);
  try {
    const end = todayIn(acc.timeZone);
    const start = adsSyncWindow(end, await lastStoredDay(accountId), 7);
    // Daily reports are fetched in 30-day windows so a large account's backfill stays within the paging cap.
    const chunks = dateChunks(start, end, 30).map(([a, b]) => `segments.date BETWEEN '${ymd(a)}' AND '${ymd(b)}'`);
    const daily = async (select: (between: string) => string) => (await Promise.all(chunks.map((c) => q(select(c))))).flat();

    const camps = await q("SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign_budget.amount_micros, campaign_budget.total_amount_micros FROM campaign WHERE campaign.status != 'REMOVED'");
    const ids = await upsertCampaigns(
      accountId,
      camps.map((r) => ({
        externalId: s(get(r, "campaign.id"))!,
        name: s(get(r, "campaign.name")) ?? "",
        status: s(get(r, "campaign.status")) ?? null,
        channelType: s(get(r, "campaign.advertisingChannelType")) ?? null,
        biddingStrategy: s(get(r, "campaign.biddingStrategyType")) ?? null,
        dailyBudget: get(r, "campaignBudget.amountMicros") != null ? micros(s(get(r, "campaignBudget.amountMicros"))) : null,
        lifetimeBudget: get(r, "campaignBudget.totalAmountMicros") != null ? micros(s(get(r, "campaignBudget.totalAmountMicros"))) : null,
      })),
    );
    const cid = (r: Row) => ids.get(s(get(r, "campaign.id"))!);

    const groups = await q("SELECT campaign.id, ad_group.id, ad_group.name, ad_group.status FROM ad_group WHERE ad_group.status != 'REMOVED'");
    await upsertChildren("adGroup", accountId, groups.filter(cid).map((r) => ({ campaignId: cid(r)!, externalId: s(get(r, "adGroup.id"))!, name: s(get(r, "adGroup.name")) ?? "", status: s(get(r, "adGroup.status")) ?? null })));
    const ads = await q("SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'");
    await upsertChildren(
      "ad",
      accountId,
      ads.filter(cid).map((r) => {
        const headlines = get(r, "adGroupAd.ad.responsiveSearchAd.headlines") as { text?: string }[] | undefined;
        const id = s(get(r, "adGroupAd.ad.id"))!;
        return { campaignId: cid(r)!, externalId: id, name: s(get(r, "adGroupAd.ad.name")) ?? headlines?.[0]?.text ?? `Ad ${id}`, type: s(get(r, "adGroupAd.ad.type")) ?? null, status: s(get(r, "adGroupAd.status")) ?? null, adGroupExternalId: s(get(r, "adGroup.id")) ?? null, headline: headlines?.map((h) => h.text).filter(Boolean).slice(0, 3).join(" | ") || null };
      }),
    );
    const kws = await q("SELECT campaign.id, ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.quality_info.quality_score FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' AND ad_group_criterion.negative = FALSE");
    await upsertChildren(
      "adKeyword",
      accountId,
      kws.filter(cid).map((r) => {
        const qs = get(r, "adGroupCriterion.qualityInfo.qualityScore");
        return { campaignId: cid(r)!, externalId: s(get(r, "adGroupCriterion.criterionId"))!, adGroupExternalId: s(get(r, "adGroup.id"))!, text: s(get(r, "adGroupCriterion.keyword.text")) ?? "", matchType: s(get(r, "adGroupCriterion.keyword.matchType")) ?? null, status: s(get(r, "adGroupCriterion.status")) ?? null, qualityScore: qs == null ? null : Number(qs) };
      }),
    );

    const M = "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value";
    const rows: MetricRow[] = [];
    const push = async (r: Row, level: MetricRow["level"], entityId: string) => {
      const campaignId = await ensureCampaign(ids, accountId, s(get(r, "campaign.id"))!, s(get(r, "campaign.name")));
      rows.push({ campaignId, date: new Date(`${r.segments!.date}T00:00:00.000Z`), level, entityId, ...mapGadsMetrics(r.metrics), leads: null });
    };
    for (const r of await daily((b) => `SELECT campaign.id, campaign.name, segments.date, ${M} FROM campaign WHERE ${b}`)) await push(r, "campaign", "");
    for (const r of await daily((b) => `SELECT campaign.id, campaign.name, ad_group.id, segments.date, ${M} FROM ad_group WHERE ${b}`)) await push(r, "adgroup", s(get(r, "adGroup.id"))!);
    for (const r of await daily((b) => `SELECT campaign.id, campaign.name, ad_group_ad.ad.id, segments.date, ${M} FROM ad_group_ad WHERE ${b}`)) await push(r, "ad", s(get(r, "adGroupAd.ad.id"))!);
    for (const r of await daily((b) => `SELECT campaign.id, campaign.name, ad_group.id, ad_group_criterion.criterion_id, segments.date, ${M} FROM keyword_view WHERE ${b}`)) await push(r, "keyword", `${s(get(r, "adGroup.id"))}~${s(get(r, "adGroupCriterion.criterionId"))}`);
    const n = await replaceMetrics(accountId, start, end, rows);

    // Search terms (Search / Shopping / PMax-in-search campaigns): replaced for the window.
    const terms = await daily((b) => `SELECT campaign.id, campaign.name, ad_group.id, search_term_view.search_term, search_term_view.status, segments.search_term_match_type, segments.date, ${M} FROM search_term_view WHERE ${b}`);
    const termRows: Prisma.AdSearchTermCreateManyInput[] = [];
    for (const r of terms) {
      const m = mapGadsMetrics(r.metrics);
      termRows.push({
        campaignId: await ensureCampaign(ids, accountId, s(get(r, "campaign.id"))!, s(get(r, "campaign.name"))),
        adGroupExternalId: s(get(r, "adGroup.id")) ?? "",
        date: new Date(`${r.segments!.date}T00:00:00.000Z`),
        term: s(get(r, "searchTermView.searchTerm")) ?? "",
        status: s(get(r, "searchTermView.status")) ?? null,
        matchType: r.segments?.searchTermMatchType ?? null,
        impressions: m.impressions,
        clicks: m.clicks,
        spend: new Prisma.Decimal(m.spend.toFixed(2)),
        conversions: m.conversions,
        conversionValue: m.conversionValue == null ? null : new Prisma.Decimal(m.conversionValue.toFixed(2)),
      });
    }
    await db.$transaction(async (tx) => {
      await lockAccount(tx, accountId);
      await tx.adSearchTerm.deleteMany({ where: { campaign: { accountId }, date: { gte: start, lte: end } } });
      for (let i = 0; i < termRows.length; i += 2000) await tx.adSearchTerm.createMany({ data: termRows.slice(i, i + 2000) });
    }, { timeout: 120_000 });

    await finishSync(accountId, start);
    return { campaigns: camps.length, rows: n, searchTerms: termRows.length, from: ymd(start) };
  } catch (e) {
    await db.adAccount.update({ where: { id: accountId }, data: { lastError: (e as Error).message.slice(0, 500) } });
    throw e;
  }
}
