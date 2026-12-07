import "server-only";
import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { singleFlight } from "@/lib/single-flight";
import { todayIn } from "@/lib/google/ranges";
import { adsSyncWindow, dateChunks, ensureCampaign, finishSync, lastStoredDay, replaceMetrics, upsertCampaigns, upsertChildren, type MetricRow } from "@/lib/ads/store";
import { metaFetch, metaPaged, withUserToken } from "./oauth";
import { fromMinor, mapAdInsight, type RawAdInsight } from "./mappers";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const ACCOUNT_STATUS: Record<number, string> = { 1: "ACTIVE", 2: "DISABLED", 3: "UNSETTLED", 7: "PENDING_RISK_REVIEW", 8: "PENDING_SETTLEMENT", 9: "IN_GRACE_PERIOD", 100: "PENDING_CLOSURE", 101: "CLOSED", 201: "ANY_ACTIVE", 202: "ANY_CLOSED" };

type RawAccount = { id: string; account_id: string; name?: string; currency?: string; timezone_name?: string; account_status?: number; business?: { id: string; name: string } };

export async function discoverMetaAdAccounts(integrationId: string) {
  return withUserToken(integrationId, async (token) => {
    const list = await metaPaged<RawAccount>(token, "/me/adaccounts", { fields: "id,account_id,name,currency,timezone_name,account_status,business{id,name}", limit: 200 }, 2000);
    return list.map((a) => ({ id: a.id, name: a.name ?? a.id, currency: a.currency ?? "USD", timeZone: a.timezone_name ?? null, status: ACCOUNT_STATUS[a.account_status ?? 0] ?? null, business: a.business ?? null }));
  });
}

export async function linkMetaAdAccount(integrationId: string, companyId: string, actId: string) {
  const a = (await discoverMetaAdAccounts(integrationId)).find((x) => x.id === actId);
  if (!a) throw badRequest("That ad account isn't accessible with this Meta connection");
  const data = { integrationId, name: a.name, currency: a.currency, timeZone: a.timeZone, status: a.status, isActive: true, source: "API" as const, lastError: null };
  const acc = await db.adAccount.upsert({ where: { companyId_platform_externalId: { companyId, platform: "META", externalId: a.id } }, create: { companyId, platform: "META", externalId: a.id, ...data }, update: data });
  return { id: acc.id, label: a.name };
}

type RawCampaign = { id: string; name: string; status?: string; effective_status?: string; objective?: string; daily_budget?: string; lifetime_budget?: string; start_time?: string; stop_time?: string; bid_strategy?: string };
type RawAdSet = { id: string; name: string; campaign_id: string; status?: string; effective_status?: string; daily_budget?: string };
type RawAd = { id: string; name: string; adset_id?: string; campaign_id: string; status?: string; effective_status?: string };
type InsightRow = RawAdInsight & { campaign_name?: string };

const ALL_STATUSES = ["ACTIVE", "PAUSED", "DELETED", "ARCHIVED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "IN_PROCESS", "WITH_ISSUES"];
const day = (s?: string) => (s ? new Date(`${s.slice(0, 10)}T00:00:00.000Z`) : null);

/** Campaigns, ad sets, ads and daily insights (campaign / ad set / ad level) in the ad account's time zone. */
export const syncMetaAdAccount = (accountId: string) => singleFlight(`ads:${accountId}`, () => syncMetaAdAccountNow(accountId));

async function syncMetaAdAccountNow(accountId: string) {
  const acc = await db.adAccount.findUnique({ where: { id: accountId } });
  if (!acc || acc.platform !== "META" || !acc.integrationId || !acc.isActive) return { skipped: "not connected" };
  const act = acc.externalId;
  try {
    return await withUserToken(acc.integrationId, async (token) => {
      const info = await metaFetch<RawAccount>(token, `/${act}`, { params: { fields: "name,currency,timezone_name,account_status" } });
      const currency = info.currency ?? acc.currency;
      const end = todayIn(info.timezone_name ?? acc.timeZone);
      const start = adsSyncWindow(end, await lastStoredDay(accountId), 7);

      const campaigns = await metaPaged<RawCampaign>(token, `/${act}/campaigns`, { fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,bid_strategy", limit: 200 }, 20_000, true);
      const ids = await upsertCampaigns(
        accountId,
        campaigns.map((c) => ({ externalId: c.id, name: c.name, status: c.effective_status ?? c.status ?? null, objective: c.objective ?? null, biddingStrategy: c.bid_strategy ?? null, dailyBudget: fromMinor(c.daily_budget, currency), lifetimeBudget: fromMinor(c.lifetime_budget, currency), startDate: day(c.start_time), endDate: day(c.stop_time) })),
      );
      const adsets = await metaPaged<RawAdSet>(token, `/${act}/adsets`, { fields: "id,name,campaign_id,status,effective_status,daily_budget", limit: 200 }, 50_000, true);
      const ads = await metaPaged<RawAd>(token, `/${act}/ads`, { fields: "id,name,adset_id,campaign_id,status,effective_status", limit: 200 }, 100_000, true);
      await upsertChildren("adGroup", accountId, adsets.filter((s) => ids.has(s.campaign_id)).map((s) => ({ campaignId: ids.get(s.campaign_id)!, externalId: s.id, name: s.name, status: s.effective_status ?? s.status ?? null, dailyBudget: fromMinor(s.daily_budget, currency) })));
      await upsertChildren("ad", accountId, ads.filter((a) => ids.has(a.campaign_id)).map((a) => ({ campaignId: ids.get(a.campaign_id)!, externalId: a.id, name: a.name, status: a.effective_status ?? a.status ?? null, adGroupExternalId: a.adset_id ?? null })));

      const rows: MetricRow[] = [];
      const fields = "campaign_id,campaign_name,adset_id,ad_id,date_start,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values";
      for (const [level, lv] of [["campaign", "campaign"], ["adset", "adgroup"], ["ad", "ad"]] as const) {
        const ins: InsightRow[] = [];
        for (const [a, b] of dateChunks(start, end, 30)) {
          ins.push(
            ...(await metaPaged<InsightRow>(
              token,
              `/${act}/insights`,
              {
                level,
                time_increment: 1,
                time_range: JSON.stringify({ since: ymd(a), until: ymd(b) }),
                fields,
                limit: 500,
                // Match Ads Manager: each ad set's own attribution setting, and include archived/deleted objects
                // (account-level insights leave them out by default, which would drop their spend on re-sync).
                use_unified_attribution_setting: true,
                filtering: JSON.stringify([{ field: `${level}.effective_status`, operator: "IN", value: ALL_STATUSES }]),
              },
              200_000,
              true,
            )),
          );
        }
        for (const r of ins) {
          if (!r.campaign_id) continue;
          const campaignId = await ensureCampaign(ids, accountId, r.campaign_id, r.campaign_name);
          const { date, ...m } = mapAdInsight(r);
          rows.push({ ...m, campaignId, date: new Date(`${date}T00:00:00.000Z`), level: lv, entityId: lv === "campaign" ? "" : lv === "adgroup" ? (r.adset_id ?? "") : (r.ad_id ?? "") });
        }
      }
      const n = await replaceMetrics(accountId, start, end, rows);
      await finishSync(accountId, start, { name: info.name ?? acc.name, currency, timeZone: info.timezone_name ?? acc.timeZone, status: ACCOUNT_STATUS[info.account_status ?? 0] ?? acc.status });
      return { campaigns: campaigns.length, rows: n, from: ymd(start) };
    });
  } catch (e) {
    await db.adAccount.update({ where: { id: accountId }, data: { lastError: (e as Error).message.slice(0, 500) } });
    throw e;
  }
}
