import "server-only";
import { db } from "@/lib/db";
import { startWebsiteAudit, runRankChecks } from "@/lib/seo/actions";
import { runAudit } from "@/lib/seo/crawler";
import { verifyBacklink, verifyGuestPost } from "@/lib/seo/verify";

/** Start scheduled audits that are due, and recover audits stuck in QUEUED (e.g. after a restart). */
export async function scheduledAudits(now = new Date()) {
  const due = await db.website.findMany({ where: { auditFrequency: { not: "NONE" }, nextAuditAt: { lte: now }, isActive: true, company: { archivedAt: null } }, take: 20 });
  let started = 0;
  for (const w of due) {
    await db.website.update({ where: { id: w.id }, data: { nextAuditAt: new Date(now.getTime() + (w.auditFrequency === "WEEKLY" ? 7 : 30) * 864e5) } });
    try {
      await startWebsiteAudit(null, w.id, { scheduled: true });
      started++;
    } catch {
      /* already running */
    }
  }
  // Recovery: queued > 5 min, or running > 2 h (process died) → mark failed / retry queued
  const stale = await db.seoAudit.findMany({ where: { OR: [{ status: "QUEUED", startedAt: { lt: new Date(now.getTime() - 5 * 60e3) } }] }, take: 5 });
  for (const a of stale) await runAudit(a.id);
  await db.seoAudit.updateMany({ where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - 2 * 3600e3) } }, data: { status: "FAILED", error: "Audit was interrupted (server restart or timeout)", finishedAt: now } });
  return { started, recovered: stale.length };
}

/** Re-check published/verified backlinks & guest posts weekly; detects lost links (notifies). */
export async function backlinkMonitor(now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * 864e5);
  // LOST links are re-checked too, so a link that comes back (or was wrongly marked) recovers to VERIFIED.
  const links = await db.backlink.findMany({ where: { status: { in: ["PUBLISHED", "VERIFIED", "LOST"] }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: weekAgo } }] }, select: { id: true }, orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } }, take: 40 });
  let lost = 0;
  for (const l of links) {
    const r = await verifyBacklink(l.id).catch(() => null);
    if (r?.record.status === "LOST") lost++;
  }
  const posts = await db.guestPost.findMany({ where: { status: { in: ["PUBLISHED", "VERIFIED", "LOST"] }, publishedUrl: { not: null }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: weekAgo } }] }, select: { id: true }, orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } }, take: 20 });
  for (const p of posts) await verifyGuestPost(p.id).catch(() => null);
  return { backlinksChecked: links.length, guestPostsChecked: posts.length, lost };
}

/** Weekly rank tracking for active keywords — only when DataForSEO is connected (never fabricated). */
export async function rankTracking(now = new Date()) {
  const conn = await db.integration.findFirst({ where: { provider: "dataforseo", companyId: null, status: "CONNECTED" } });
  if (!conn) return { skipped: "DataForSEO not connected" };
  const weekAgo = new Date(now.getTime() - 7 * 864e5);
  const rows = await db.keyword.findMany({
    where: {
      status: { in: ["APPROVED", "ASSIGNED", "IN_PROGRESS", "RANKING"] },
      company: { archivedAt: null },
      // Only keywords we can actually check (a website or company URL to look for) — otherwise they'd block the queue.
      AND: [{ OR: [{ rankCheckedAt: null }, { rankCheckedAt: { lt: weekAgo } }] }, { OR: [{ websiteId: { not: null } }, { company: { website: { not: null } } }] }],
    },
    include: { website: { select: { url: true } }, company: { select: { website: true, targetCountry: true } } },
    orderBy: { rankCheckedAt: { sort: "asc", nulls: "first" } },
    take: 50,
  });
  if (!rows.length) return { checked: 0 };
  return runRankChecks(rows);
}
