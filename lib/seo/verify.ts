import "server-only";
import type { LinkType } from "@prisma/client";
import { db } from "@/lib/db";
import { safeFetch } from "@/lib/net/safe-fetch";
import { analyzeHtml } from "./analyzer";
import { audit } from "@/lib/services/audit";
import { domainOf } from "./records";

/** Blocked/rate-limited/server errors say nothing about whether the link exists — never mark LOST on these. */
export const inconclusive = (result: string) => result === "ERROR" || /^HTTP_(401|403|408|425|429|5\d\d)$/.test(result);

export type LinkCheck = { result: string; found: boolean; linkType?: LinkType; anchor?: string; href?: string; httpStatus?: number; noindex?: boolean };

const TRACKING = /^(utm_|gclid|fbclid|mc_|_hs|ref$)/i;
/** Compare URLs ignoring protocol, www, trailing slash, fragment and tracking parameters. */
const key = (u: string) => {
  try {
    const x = new URL(u);
    [...x.searchParams.keys()].forEach((k) => TRACKING.test(k) && x.searchParams.delete(k));
    x.searchParams.sort();
    const q = x.searchParams.toString();
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "") || "/"}${q ? `?${q}` : ""}`.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
};

/**
 * Fetches the linking page and looks for a link to `target`.
 * target = exact URL, or { domains } to accept any link to those domains (guest posts without a target URL).
 */
export async function checkLink(sourceUrl: string, target: string | { domains: string[] }): Promise<LinkCheck> {
  let r;
  try {
    r = await safeFetch(sourceUrl, { timeoutMs: 20000 });
  } catch (e) {
    return { result: "ERROR", found: false, anchor: (e as Error).message.slice(0, 200) };
  }
  if (r.status >= 400) return { result: `HTTP_${r.status}`, found: false, httpStatus: r.status };
  const a = analyzeHtml(r.body, { url: sourceUrl, finalUrl: r.url, statusCode: r.status, redirects: r.redirects, loadMs: r.ms, headers: r.headers });
  const links = [...a.externalLinks, ...a.internalLinks];
  const match =
    typeof target === "string"
      ? links.find((l) => key(l.href) === key(target))
      : links.find((l) => target.domains.some((d) => domainOf(l.href) === d || domainOf(l.href).endsWith(`.${d}`)));
  if (!match) return { result: "LINK_MISSING", found: false, httpStatus: r.status, noindex: a.noindex };
  const linkType: LinkType = match.rel.includes("sponsored") ? "SPONSORED" : match.rel.includes("ugc") ? "UGC" : match.rel.includes("nofollow") ? "NOFOLLOW" : "DOFOLLOW";
  return { result: "LINK_FOUND", found: true, linkType, anchor: match.text, href: match.href, httpStatus: r.status, noindex: a.noindex };
}

/** Verify one backlink record and update status. Previously verified links that disappear become LOST (+ notification). */
export async function verifyBacklink(id: string, actorId?: string) {
  const b = await db.backlink.findUnique({ where: { id }, include: { company: { select: { managerId: true } } } });
  if (!b) return null;
  const c = await checkLink(b.sourceUrl, b.destinationUrl);
  const now = new Date();
  const data: Record<string, unknown> = { lastCheckedAt: now, checkResult: c.result };
  if (c.found) {
    data.linkType = c.linkType;
    data.verifiedAt = now;
    if (!b.anchorText && c.anchor) data.anchorText = c.anchor.slice(0, 300);
    if (["PUBLISHED", "VERIFIED", "LOST", "CONTENT_SUBMITTED"].includes(b.status)) data.status = "VERIFIED";
    if (b.status === "LOST") data.lostAt = null; // the link is back
    if (!b.publishedAt) data.publishedAt = now;
  } else if (b.status === "VERIFIED" && !inconclusive(c.result)) {
    data.status = "LOST";
    data.lostAt = now;
    const recipients = [...new Set([b.assigneeId, b.company.managerId].filter((x): x is string => !!x))];
    if (recipients.length)
      await db.notification.createMany({
        data: recipients.map((userId) => ({ userId, companyId: b.companyId, type: "BACKLINK_LOST" as const, title: `Backlink lost: ${b.refDomain}`, body: `${b.sourceUrl} no longer links to ${b.destinationUrl} (${c.result})`, link: `/seo/backlinks?refDomain=${encodeURIComponent(b.refDomain)}` })),
      });
  }
  const updated = await db.backlink.update({ where: { id }, data });
  if (data.status && data.status !== b.status) {
    await audit({ userId: actorId ?? null, action: "backlink.verify", entityType: "backlink", entityId: id, companyId: b.companyId, summary: `Backlink ${b.refDomain}: ${b.status} → ${data.status} (${c.result})`, before: { status: b.status }, after: { status: data.status, checkResult: c.result } });
  }
  return { record: updated, check: c };
}

export async function verifyGuestPost(id: string, actorId?: string) {
  const g = await db.guestPost.findUnique({ where: { id }, include: { company: { include: { websites: { select: { url: true } } } } } });
  if (!g?.publishedUrl) return null;
  const domains = [...new Set([...(g.company.websites.map((w) => domainOf(w.url))), ...(g.company.website ? [domainOf(g.company.website)] : [])])];
  const c = await checkLink(g.publishedUrl, g.targetUrl ?? { domains });
  const now = new Date();
  const data: Record<string, unknown> = { lastCheckedAt: now, checkResult: c.result };
  if (c.found) {
    data.verifiedAt = now;
    if (["PUBLISHED", "LOST", "CONTENT_SUBMITTED"].includes(g.status)) data.status = "VERIFIED";
    if (g.status === "LOST") data.lostAt = null;
    if (!g.publishedAt) data.publishedAt = now;
  } else if (g.status === "VERIFIED" && !inconclusive(c.result)) {
    data.status = "LOST";
    data.lostAt = now;
  }
  const updated = await db.guestPost.update({ where: { id }, data });
  if (data.status && data.status !== g.status) await audit({ userId: actorId ?? null, action: "guestPost.verify", entityType: "guestPost", entityId: id, companyId: g.companyId, summary: `Guest post ${g.status} → ${data.status} (${c.result})` });
  return { record: updated, check: c };
}
