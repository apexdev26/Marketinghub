import "server-only";
import { db } from "@/lib/db";
import { syncGa4, syncGbp, syncGsc } from "@/lib/google/sync";

/** Incremental Google sync: GA4 & Search Console every 6 h, Business Profile reviews every 2 h. Errors are recorded per source. */
export async function googleSync(now = new Date()) {
  const sixH = new Date(now.getTime() - 6 * 3600e3);
  const twoH = new Date(now.getTime() - 2 * 3600e3);
  const live = { integrationId: { not: null }, isActive: true, company: { archivedAt: null } };
  const [ga, gsc, gbp] = await Promise.all([
    db.analyticsAccount.findMany({ where: { ...live, OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: sixH } }] }, select: { id: true }, take: 25 }),
    db.searchConsoleAccount.findMany({ where: { ...live, OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: sixH } }] }, select: { id: true }, take: 25 }),
    db.businessProfile.findMany({ where: { ...live, OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: twoH } }] }, select: { id: true }, take: 50 }),
  ]);
  let ok = 0;
  let failed = 0;
  const run = async (fn: (id: string) => Promise<unknown>, ids: { id: string }[]) => {
    for (const { id } of ids) {
      try {
        await fn(id);
        ok++;
      } catch {
        failed++; // recorded on the source's lastError
      }
    }
  };
  await run(syncGa4, ga);
  await run(syncGsc, gsc);
  await run(syncGbp, gbp);
  return { ga4: ga.length, searchConsole: gsc.length, businessProfiles: gbp.length, ok, failed };
}
