import "server-only";
import { Prisma, type AdPlatform } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { randomToken } from "@/lib/crypto";
import { col, dateCell, hasCol, numCell, type ImportResult } from "@/lib/manual-import";
import { addDaysKey, todayKey } from "@/lib/utils";
import { syncMetaAdAccount } from "@/lib/meta/ads";
import { syncGoogleAdsAccount } from "@/lib/google/ads";

export async function scopedAdAccounts(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  const list = await db.adAccount.findMany({
    where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] },
    include: { company: { select: { id: true, name: true } } },
    orderBy: [{ company: { name: "asc" } }, { platform: "asc" }, { name: "asc" }],
  });
  // Connection health (for the "Live API" vs stale label) — status only, never credentials.
  const ids = [...new Set(list.map((a) => a.integrationId).filter((x): x is string => !!x))];
  const status = new Map((ids.length ? await db.integration.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } }) : []).map((i) => [i.id, i.status as string]));
  return list.map((a) => ({ ...a, integration: a.integrationId ? { status: status.get(a.integrationId) ?? "NOT_CONFIGURED" } : null }));
}

async function loadAccount(user: SessionUser, id: string) {
  const acc = await db.adAccount.findUnique({ where: { id } });
  if (!acc) throw notFound("Ad account");
  const scope = await getScope(user);
  assertCompany(scope, acc.companyId);
  return { acc, scope };
}

export async function createManualAdAccount(user: SessionUser, input: { companyId: string; platform: AdPlatform; name: string; currency: string }) {
  assertManages(await getScope(user), input.companyId);
  const acc = await db.adAccount.create({ data: { companyId: input.companyId, platform: input.platform, externalId: `manual-${randomToken(6)}`, name: input.name, currency: input.currency, source: "MANUAL" } });
  await audit({ userId: user.id, action: "ads.account_create", entityType: "AdAccount", entityId: acc.id, companyId: input.companyId, summary: `Added manual ${input.platform === "META" ? "Meta" : "Google"} Ads account "${input.name}"` });
  return { id: acc.id };
}

export async function updateAdAccount(user: SessionUser, id: string, data: { monthlyBudget?: number | null; isActive?: boolean; name?: string }) {
  const { acc, scope } = await loadAccount(user, id);
  assertManages(scope, acc.companyId);
  if (data.name !== undefined && acc.source === "API") throw badRequest("Connected account names come from the ad platform");
  if (data.isActive === true && acc.source === "API" && !acc.integrationId) throw badRequest("Reconnect the platform and re-link the account to reactivate it");
  const before = { monthlyBudget: acc.monthlyBudget?.toString() ?? null, isActive: acc.isActive };
  await db.adAccount.update({
    where: { id },
    data: {
      ...(data.monthlyBudget !== undefined ? { monthlyBudget: data.monthlyBudget == null ? null : new Prisma.Decimal(data.monthlyBudget.toFixed(2)), budgetAlertMonth: null } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.name !== undefined ? { name: data.name } : {}),
    },
  });
  await audit({ userId: user.id, action: "ads.account_update", entityType: "AdAccount", entityId: id, companyId: acc.companyId, summary: `Updated ${acc.name}`, before, after: data });
}

export async function deleteAdAccount(user: SessionUser, id: string) {
  const { acc, scope } = await loadAccount(user, id);
  if (acc.source === "API" && !can(user.role, "integration.manage")) throw forbidden("Only a Super Admin can unlink a connected ad account");
  assertManages(scope, acc.companyId);
  await db.adAccount.delete({ where: { id } });
  await audit({ userId: user.id, action: "ads.account_delete", entityType: "AdAccount", entityId: id, companyId: acc.companyId, summary: `Removed ad account "${acc.name}" and its stored data (nothing changed on the platform)` });
}

export function runAdSync(acc: { id: string; platform: AdPlatform }) {
  return acc.platform === "META" ? syncMetaAdAccount(acc.id) : syncGoogleAdsAccount(acc.id);
}

export async function syncAdAccountNow(user: SessionUser, id: string) {
  const { acc, scope } = await loadAccount(user, id);
  assertManages(scope, acc.companyId);
  if (acc.source !== "API" || !acc.integrationId) throw badRequest("This is a manual account — import a CSV instead of syncing");
  return runAdSync(acc);
}

export async function assertAdImport(user: SessionUser, id: string) {
  const { acc, scope } = await loadAccount(user, id);
  assertManages(scope, acc.companyId);
  if (acc.source !== "MANUAL") throw badRequest("Only manual ad accounts accept imports — connected accounts are synced from the platform");
  return acc;
}

/** Manual campaign-level daily rows: Date, Campaign, Spend, Impressions, Clicks (+ optional Reach, Link clicks, Leads, Conversions, Conversion value). */
export async function importAdMetrics(user: SessionUser, id: string, rows: Record<string, string>[], dryRun: boolean): Promise<ImportResult> {
  const acc = await assertAdImport(user, id);
  if (rows.length > 20000) throw badRequest("Import is limited to 20,000 rows");
  // Impressions and clicks are required too: a missing value would otherwise be stored (and shown) as 0.
  const missing = [["Date"], ["Campaign", "Campaign name"], ["Spend", "Cost", "Amount spent"], ["Impressions", "Impr."], ["Clicks"]].filter((names) => !hasCol(rows, ...names)).map((n) => n[0]);
  if (missing.length) throw badRequest(`Missing required column(s): ${missing.join(", ")}`);
  const errors: ImportResult["errors"] = [];
  const valid = new Map<string, { campaign: string; date: Date; spend: number; impressions: number; clicks: number; reach: number | null; linkClicks: number | null; leads: number | null; conversions: number | null; conversionValue: number | null }>();
  const latest = addDaysKey(todayKey(), 1);
  for (const r of rows) {
    const rowNo = Number(r.__row) || 0;
    try {
      const date = dateCell(col(r, "Date", "Day"));
      if (date > latest) throw new Error("Date is in the future");
      const campaign = col(r, "Campaign", "Campaign name").slice(0, 300);
      if (!campaign) throw new Error("Campaign is required");
      const spend = numCell(col(r, "Spend", "Cost", "Amount spent"), "Spend");
      if (spend == null) throw new Error("Spend is required");
      const impressions = numCell(col(r, "Impressions", "Impr."), "Impressions", { int: true });
      const clicks = numCell(col(r, "Clicks"), "Clicks", { int: true });
      if (impressions == null || clicks == null) throw new Error("Impressions and Clicks are required (enter 0 if there were none)");
      const key = `${campaign.toLowerCase()}|${date.toISOString()}`;
      if (valid.has(key)) throw new Error(`Duplicate row for "${campaign}" on ${date.toISOString().slice(0, 10)}`);
      valid.set(key, {
        campaign,
        date,
        spend,
        impressions,
        clicks,
        reach: numCell(col(r, "Reach"), "Reach", { int: true }),
        linkClicks: numCell(col(r, "Link clicks"), "Link clicks", { int: true }),
        leads: numCell(col(r, "Leads", "Results (leads)"), "Leads", { int: true }),
        conversions: numCell(col(r, "Conversions", "Purchases"), "Conversions"),
        conversionValue: numCell(col(r, "Conversion value", "Conv. value", "Purchase value"), "Conversion value"),
      });
    } catch (e) {
      errors.push({ row: rowNo, message: (e as Error).message });
    }
  }
  if (dryRun) return { valid: valid.size, failed: errors.length, errors: errors.slice(0, 200) };
  const campaignIds = new Map<string, string>();
  for (const v of valid.values()) {
    const ext = `manual:${v.campaign.toLowerCase()}`;
    let campaignId = campaignIds.get(ext);
    if (!campaignId) {
      campaignId = (await db.adCampaign.upsert({ where: { accountId_externalId: { accountId: id, externalId: ext } }, create: { accountId: id, externalId: ext, name: v.campaign }, update: {}, select: { id: true } })).id;
      campaignIds.set(ext, campaignId);
    }
    const data = { spend: new Prisma.Decimal(v.spend.toFixed(2)), impressions: v.impressions, clicks: v.clicks, reach: v.reach, linkClicks: v.linkClicks, leads: v.leads, conversions: v.conversions, conversionValue: v.conversionValue == null ? null : new Prisma.Decimal(v.conversionValue.toFixed(2)), source: "MANUAL" as const };
    await db.adMetric.upsert({ where: { campaignId_date_level_entityId: { campaignId, date: v.date, level: "campaign", entityId: "" } }, create: { campaignId, date: v.date, level: "campaign", entityId: "", ...data }, update: data });
  }
  const first = await db.adMetric.findFirst({ where: { campaign: { accountId: id } }, orderBy: { date: "asc" }, select: { date: true } });
  await db.adAccount.update({ where: { id }, data: { lastSyncedAt: new Date(), syncedFrom: first?.date ?? null } });
  await audit({ userId: user.id, action: "ads.manual_import", entityType: "AdAccount", entityId: id, companyId: acc.companyId, summary: `Imported ${valid.size} manual campaign-day rows for ${acc.name}` });
  return { valid: valid.size, failed: errors.length, errors: errors.slice(0, 200), imported: valid.size };
}
