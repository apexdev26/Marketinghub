import "server-only";
import type { SocialPlatform } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { storage } from "@/lib/storage";
import { syncFacebookPage } from "@/lib/meta/pages";
import { col, dateCell, hasCol, numCell, type ImportResult } from "@/lib/manual-import";
import { addDaysKey, todayKey } from "@/lib/utils";

const PUBLIC = { id: true, companyId: true, platform: true, name: true, url: true, pictureUrl: true, category: true, businessName: true, followers: true, source: true, isActive: true, integrationId: true, externalId: true, lastSyncedAt: true, syncedFrom: true, lastError: true, unavailableMetrics: true, pageTasks: true, company: { select: { id: true, name: true } } } as const;

/** Social accounts in scope (never includes the encrypted page token). */
export async function scopedSocialAccounts(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  return db.socialAccount.findMany({
    where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] },
    select: PUBLIC,
    orderBy: [{ company: { name: "asc" } }, { platform: "asc" }, { name: "asc" }],
  });
}

/** People a post can be assigned to, with the companies each can work on ("all" = Super Admin). Members only see themselves. */
export async function assignableUsers(user: SessionUser) {
  const scope = await getScope(user);
  if (scope.role === "MEMBER") return [{ id: user.id, fullName: user.fullName, companyIds: scope.companyIds as string[] | "all" }];
  const users = await db.user.findMany({
    where: { isActive: true, OR: [{ role: "SUPER_ADMIN" }, { companyMemberships: { some: scope.all ? {} : { companyId: { in: scope.companyIds } } } }, { managedCompanies: { some: scope.all ? {} : { id: { in: scope.companyIds } } } }] },
    select: { id: true, fullName: true, role: true, companyMemberships: { select: { companyId: true } }, managedCompanies: { select: { id: true } } },
    orderBy: { fullName: "asc" },
  });
  return users.map((u) => ({ id: u.id, fullName: u.fullName, companyIds: u.role === "SUPER_ADMIN" ? ("all" as const) : [...u.companyMemberships.map((m) => m.companyId), ...u.managedCompanies.map((c) => c.id)] }));
}

async function loadAccount(user: SessionUser, id: string) {
  const acc = await db.socialAccount.findUnique({ where: { id } });
  if (!acc) throw notFound("Social account");
  const scope = await getScope(user);
  assertCompany(scope, acc.companyId);
  return { acc, scope };
}

/** Manual account (any platform) — posts are planned/approved here and published by hand; numbers entered or imported. */
export async function createManualAccount(user: SessionUser, input: { companyId: string; platform: SocialPlatform; name: string; url?: string | null }) {
  assertManages(await getScope(user), input.companyId);
  const acc = await db.socialAccount.create({ data: { companyId: input.companyId, platform: input.platform, name: input.name, url: input.url ?? null, source: "MANUAL" } });
  await audit({ userId: user.id, action: "social.account_create", entityType: "SocialAccount", entityId: acc.id, companyId: input.companyId, summary: `Added manual ${input.platform} account "${input.name}"` });
  return { id: acc.id };
}

export async function updateAccount(user: SessionUser, id: string, data: { name?: string; url?: string | null; isActive?: boolean }) {
  const { acc, scope } = await loadAccount(user, id);
  assertManages(scope, acc.companyId);
  if (acc.source === "API" && (data.name !== undefined || data.url !== undefined)) throw badRequest("Name and link of connected pages come from Meta");
  if (data.isActive === true && acc.source === "API" && !acc.integrationId) throw badRequest("Reconnect Meta and re-link the page to reactivate it");
  await db.socialAccount.update({ where: { id }, data });
  await audit({ userId: user.id, action: "social.account_update", entityType: "SocialAccount", entityId: id, companyId: acc.companyId, summary: `Updated ${acc.name}` });
}

/** Removes the account with its posts, media and metrics from MarketingHub (nothing is deleted on the platform). */
export async function deleteAccount(user: SessionUser, id: string) {
  const { acc, scope } = await loadAccount(user, id);
  if (acc.source === "API" && !can(user.role, "integration.manage")) throw forbidden("Only a Super Admin can unlink a connected page");
  assertManages(scope, acc.companyId);
  const media = await db.socialMedia.findMany({ where: { post: { accountId: id } }, select: { key: true } });
  await db.socialAccount.delete({ where: { id } });
  for (const m of media) await storage().remove(m.key);
  await audit({ userId: user.id, action: "social.account_delete", entityType: "SocialAccount", entityId: id, companyId: acc.companyId, summary: `Removed ${acc.platform} account "${acc.name}" and its stored posts/metrics` });
}

export async function syncAccountNow(user: SessionUser, id: string) {
  const { acc, scope } = await loadAccount(user, id);
  assertManages(scope, acc.companyId);
  if (acc.source !== "API" || !acc.integrationId) throw badRequest("This is a manual account — import its numbers instead of syncing");
  if (acc.platform !== "FACEBOOK") throw badRequest(`${acc.platform} sync isn't enabled yet`);
  return syncFacebookPage(id);
}

/** Authorise BEFORE the upload is read: managers only, manual accounts only (API history is never mixed with manual rows). */
export async function assertSocialImport(user: SessionUser, id: string) {
  const { acc, scope } = await loadAccount(user, id);
  assertManages(scope, acc.companyId);
  if (acc.source !== "MANUAL") throw badRequest("Only manual accounts accept imports — connected pages are synced from Meta");
  return acc;
}

/** Daily page numbers for a manual account. Rows replace existing rows for the same date. */
export async function importSocialMetrics(user: SessionUser, id: string, rows: Record<string, string>[], dryRun: boolean): Promise<ImportResult> {
  const acc = await assertSocialImport(user, id);
  if (rows.length > 5000) throw badRequest("Import is limited to 5,000 rows");
  if (!hasCol(rows, "Date")) throw badRequest("The file needs a Date column (YYYY-MM-DD)");
  const errors: ImportResult["errors"] = [];
  const valid = new Map<string, { date: Date; reach: number | null; impressions: number | null; engagement: number | null; followers: number | null; newFollowers: number | null; videoViews: number | null; linkClicks: number | null; pageViews: number | null }>();
  const latest = addDaysKey(todayKey(), 1);
  for (const r of rows) {
    const rowNo = Number(r.__row) || 0;
    try {
      const date = dateCell(col(r, "Date", "Day"));
      if (date > latest) throw new Error("Date is in the future");
      const key = date.toISOString();
      if (valid.has(key)) throw new Error(`Duplicate date ${key.slice(0, 10)} in this file`);
      const v = {
        date,
        reach: numCell(col(r, "Reach"), "Reach", { int: true }),
        impressions: numCell(col(r, "Impressions", "Views"), "Impressions", { int: true }),
        engagement: numCell(col(r, "Engagement", "Engagements", "Post engagements"), "Engagement", { int: true }),
        followers: numCell(col(r, "Followers", "Total followers"), "Followers", { int: true }),
        newFollowers: numCell(col(r, "New followers", "Follows"), "New followers", { int: true }),
        videoViews: numCell(col(r, "Video views"), "Video views", { int: true }),
        linkClicks: numCell(col(r, "Link clicks"), "Link clicks", { int: true }),
        pageViews: numCell(col(r, "Page views", "Profile visits"), "Page views", { int: true }),
      };
      if (Object.entries(v).every(([k, x]) => k === "date" || x == null)) throw new Error("No numbers in this row");
      valid.set(key, v);
    } catch (e) {
      errors.push({ row: rowNo, message: (e as Error).message });
    }
  }
  if (dryRun) return { valid: valid.size, failed: errors.length, errors: errors.slice(0, 200) };
  for (const v of valid.values()) await db.socialMetric.upsert({ where: { accountId_date: { accountId: id, date: v.date } }, create: { accountId: id, ...v, source: "MANUAL" }, update: { ...v, source: "MANUAL" } });
  const first = await db.socialMetric.findFirst({ where: { accountId: id }, orderBy: { date: "asc" }, select: { date: true } });
  await db.socialAccount.update({ where: { id }, data: { lastSyncedAt: new Date(), syncedFrom: first?.date ?? null } });
  await audit({ userId: user.id, action: "social.manual_import", entityType: "SocialAccount", entityId: id, companyId: acc.companyId, summary: `Imported ${valid.size} days of manual numbers for ${acc.name}` });
  return { valid: valid.size, failed: errors.length, errors: errors.slice(0, 200), imported: valid.size };
}
