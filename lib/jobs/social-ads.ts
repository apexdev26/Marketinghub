import "server-only";
import { db } from "@/lib/db";
import { publishDue } from "@/lib/social/posts";
import { syncFacebookPage } from "@/lib/meta/pages";
import { runAdSync } from "@/lib/ads/accounts";
import { budgetAlerts as budgetAlertsImpl } from "@/lib/ads/reports";
import { META_PROVIDERS } from "@/lib/meta/endpoints";

/** Publishes approved posts whose scheduled time has come (run this job every few minutes). */
export const socialPublish = (now = new Date()) => publishDue(now);

/** Incremental sync of connected Facebook Pages (every 6 h) and ad accounts (every 3 h). Errors are kept on each account. */
export async function socialAdsSync(now = new Date()) {
  const sixH = new Date(now.getTime() - 6 * 3600e3);
  const threeH = new Date(now.getTime() - 3 * 3600e3);
  const [pages, ads] = await Promise.all([
    db.socialAccount.findMany({ where: { platform: "FACEBOOK", source: "API", integrationId: { not: null }, pageToken: { not: null }, isActive: true, company: { archivedAt: null }, OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: sixH } }] }, select: { id: true }, take: 25 }),
    db.adAccount.findMany({ where: { source: "API", integrationId: { not: null }, isActive: true, company: { archivedAt: null }, OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: threeH } }] }, select: { id: true, platform: true }, take: 25 }),
  ]);
  let ok = 0;
  let failed = 0;
  for (const p of pages) await syncFacebookPage(p.id).then(() => ok++, () => failed++);
  for (const a of ads) await runAdSync(a).then(() => ok++, () => failed++);
  return { pages: pages.length, adAccounts: ads.length, ok, failed };
}

export const budgetAlerts = () => budgetAlertsImpl();

/** Facebook Login tokens last ~60 days: warn Super Admins a week before a Meta connection expires (once per day at most). */
export async function metaTokenExpiry(now = new Date()) {
  const soon = new Date(now.getTime() + 7 * 864e5);
  const list = await db.integration.findMany({ where: { provider: { in: META_PROVIDERS }, status: "CONNECTED", tokenExpiresAt: { not: null, lte: soon } }, include: { company: { select: { name: true } } } });
  const admins = await db.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select: { id: true } });
  let warned = 0;
  for (const i of list) {
    const expired = i.tokenExpiresAt! <= now;
    if (expired) {
      await db.integration.update({ where: { id: i.id }, data: { status: "EXPIRED", lastError: "Access token expired — reconnect Meta" } });
    } else {
      const recent = await db.notification.findFirst({ where: { type: "SYSTEM", companyId: i.companyId, title: { startsWith: "Meta connection expires" }, createdAt: { gt: new Date(now.getTime() - 864e5) } } });
      if (recent) continue;
    }
    const days = Math.max(0, Math.ceil((i.tokenExpiresAt!.getTime() - now.getTime()) / 864e5));
    if (admins.length)
      await db.notification.createMany({
        data: admins.map((a) => ({ userId: a.id, companyId: i.companyId, type: "SYSTEM" as const, title: expired ? `Meta connection expired: ${i.company?.name ?? ""}` : `Meta connection expires in ${days} day(s): ${i.company?.name ?? ""}`, body: `${i.label ?? i.provider} — reconnect with Facebook Login, or use a system-user token that doesn't expire.`, link: `/settings/integrations/meta${i.companyId ? `?companyId=${i.companyId}` : ""}` })),
      });
    warned++;
  }
  return { checked: list.length, warned };
}
