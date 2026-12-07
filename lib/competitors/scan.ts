import "server-only";
import * as cheerio from "cheerio";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { ApiError, badRequest, notFound } from "@/lib/errors";
import { safeFetch } from "@/lib/net/safe-fetch";
import { analyzeHtml } from "@/lib/seo/analyzer";
import { allowed, readRobots } from "@/lib/seo/crawler";
import { audit } from "@/lib/services/audit";
import { assertCompanyDomain } from "./competitors";
import { sameDomain, topTerms } from "./domains";

/**
 * Website & content analysis with the built-in crawler — no provider, no estimates: everything here was fetched live
 * from the site (respecting robots.txt, SSRF-guarded). Sitemap <lastmod> dates drive the publishing-cadence view.
 */
const MAX_SAMPLE = 20;
const MAX_RUNNING = 3;
const CONTENT_PATH = /\/(blog|news|articles?|insights|resources|posts?|guides?|learn|journal|stories|updates)(\/|$)/i;

type SitemapUrl = { loc: string; lastmod: Date | null };

async function readSitemapsWithDates(origin: URL, declared: string[]) {
  const queue = declared.length ? declared.slice(0, 5) : [new URL("/sitemap.xml", origin).toString()];
  const urls = new Map<string, SitemapUrl>();
  let found = false;
  for (let n = 0; queue.length && n < 12 && urls.size < 50_000; n++) {
    const sm = queue.shift()!;
    try {
      const r = await safeFetch(sm, { timeoutMs: 15000, maxBytes: 10_000_000, accept: "application/xml,text/xml" });
      if (r.status !== 200) continue;
      const $ = cheerio.load(r.body, { xml: true });
      if ($("sitemapindex").length) {
        found = true;
        // Newest child sitemaps first (post sitemaps are usually the most recently modified).
        const kids = $("sitemap").map((_, el) => ({ loc: $(el).find("loc").first().text().trim(), lm: Date.parse($(el).find("lastmod").first().text().trim()) || 0 })).get();
        kids.sort((a, b) => b.lm - a.lm).slice(0, 8).forEach((k) => k.loc && queue.push(k.loc));
      } else if ($("urlset").length) {
        found = true;
        $("url").each((_, el) => {
          const loc = $(el).find("loc").first().text().trim();
          const lm = $(el).find("lastmod").first().text().trim();
          const d = lm ? new Date(lm) : null;
          if (loc && !urls.has(loc)) urls.set(loc, { loc, lastmod: d && !Number.isNaN(d.getTime()) ? d : null });
        });
      }
    } catch {
      /* unreachable sitemap — reported as not found */
    }
  }
  return { found, urls: [...urls.values()] };
}

function sectionOf(u: string) {
  try {
    const seg = new URL(u).pathname.split("/").filter(Boolean)[0];
    return seg ? `/${seg.toLowerCase()}` : "/";
  } catch {
    return "/";
  }
}

export async function startSiteScan(user: SessionUser, companyId: string, domain: string) {
  assertCompany(await getScope(user), companyId);
  await assertCompanyDomain(companyId, domain);
  const scan = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('site-scan-start'))`;
    const since = new Date(Date.now() - 30 * 60_000);
    if (await tx.siteScan.findFirst({ where: { companyId, domain, status: "RUNNING", startedAt: { gt: since } } })) throw badRequest("A scan of this site is already running");
    if ((await tx.siteScan.count({ where: { status: "RUNNING", startedAt: { gt: since } } })) >= MAX_RUNNING) throw new ApiError(429, "Several site scans are running — try again in a minute");
    return tx.siteScan.create({ data: { companyId, domain, url: `https://${domain}/`, triggeredById: user.id } });
  });
  await audit({ userId: user.id, action: "competitor.scan", entityType: "SiteScan", entityId: scan.id, companyId, summary: `Started website & content scan of ${domain}` });
  runSiteScan(scan.id).catch((e) => console.error("[scan] crashed", e));
  return { id: scan.id };
}

async function homepage(domain: string) {
  // https first; plain http only if the site has no TLS at all.
  for (const scheme of ["https", "http"]) {
    try {
      const url = `${scheme}://${domain}/`;
      const r = await safeFetch(url, { timeoutMs: 20000 });
      return { url, r };
    } catch (e) {
      if (scheme === "http") throw e;
    }
  }
  throw new Error("unreachable");
}

export async function runSiteScan(id: string) {
  const scan = await db.siteScan.findUnique({ where: { id } });
  if (!scan || scan.status !== "RUNNING") return;
  try {
    const { url: home, r: homeRes } = await homepage(scan.domain);
    const origin = new URL(homeRes.url || home);
    const robots = await readRobots(origin);
    if (robots.blocksAll) throw new Error("The site's robots.txt disallows crawling, so it wasn't scanned");
    const sitemap = await readSitemapsWithDates(origin, robots.sitemaps);
    const onSite = sitemap.urls.filter((u) => {
      try {
        return sameDomain(new URL(u.loc).host, scan.domain);
      } catch {
        return false;
      }
    });

    // Sections and publishing cadence (from the sitemap — what the site says it has).
    const sections = new Map<string, { count: number; recent90: number }>();
    const now = Date.now();
    const months = new Map<string, number>();
    let recent30 = 0;
    let recent90 = 0;
    let withDates = 0;
    const contentUrls: SitemapUrl[] = [];
    for (const u of onSite) {
      const s = sectionOf(u.loc);
      const e = sections.get(s) ?? { count: 0, recent90: 0 };
      e.count++;
      if (u.lastmod) {
        withDates++;
        const age = now - u.lastmod.getTime();
        if (age <= 30 * 864e5) recent30++;
        if (age <= 90 * 864e5) (recent90++, e.recent90++);
      }
      sections.set(s, e);
      if (CONTENT_PATH.test(new URL(u.loc).pathname)) {
        contentUrls.push(u);
        if (u.lastmod && now - u.lastmod.getTime() <= 365 * 864e5) {
          const k = u.lastmod.toISOString().slice(0, 7);
          months.set(k, (months.get(k) ?? 0) + 1);
        }
      }
    }

    // Sample: homepage, newest content pages, then one page per biggest section — robots-allowed only.
    const sample: string[] = [];
    const add = (u: string) => {
      try {
        const p = new URL(u);
        if (!sameDomain(p.host, scan.domain) || !allowed(p.pathname, robots.disallow) || sample.includes(p.toString())) return;
        sample.push(p.toString());
      } catch {
        /* skip */
      }
    };
    [...contentUrls].sort((a, b) => (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0)).slice(0, 8).forEach((u) => add(u.loc));
    const bySection = [...sections.entries()].sort((a, b) => b[1].count - a[1].count);
    for (const [s] of bySection) {
      const first = onSite.find((u) => sectionOf(u.loc) === s);
      if (first) add(first.loc);
      if (sample.length >= MAX_SAMPLE - 1) break;
    }

    const homeA = analyzeHtml(homeRes.body, { url: home, finalUrl: homeRes.url, statusCode: homeRes.status, redirects: homeRes.redirects, loadMs: homeRes.ms, headers: homeRes.headers });
    if (sample.length < MAX_SAMPLE - 1) homeA.internalLinks.forEach((l) => sample.length < MAX_SAMPLE - 1 && add(l.href));
    const pages: { url: string; status: number; title: string | null; h1: string | null; wordCount: number; schemaTypes: string[]; loadMs: number; content: boolean; lastmod: string | null }[] = [];
    const lastmodOf = new Map(onSite.map((u) => [u.loc, u.lastmod]));
    const todo = sample.filter((u) => u.replace(/\/$/, "") !== homeA.finalUrl.replace(/\/$/, "")).slice(0, MAX_SAMPLE - 1);
    let i = 0;
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        while (i < todo.length) {
          const u = todo[i++];
          try {
            const r = await safeFetch(u, { timeoutMs: 15000 });
            if (!/html/i.test(r.headers.get("content-type") ?? "html")) continue;
            const a = analyzeHtml(r.body, { url: u, finalUrl: r.url, statusCode: r.status, redirects: r.redirects, loadMs: r.ms, headers: r.headers });
            pages.push({ url: u, status: r.status, title: a.title, h1: a.h1[0] ?? null, wordCount: a.wordCount, schemaTypes: a.schemaTypes.filter((s) => !s.startsWith("(")), loadMs: r.ms, content: CONTENT_PATH.test(new URL(u).pathname), lastmod: lastmodOf.get(u)?.toISOString() ?? null });
          } catch {
            /* unreachable page — skipped */
          }
          await new Promise((res) => setTimeout(res, 200)); // be polite
        }
      }),
    );
    const ok = pages.filter((p) => p.status === 200);
    const content = ok.filter((p) => p.content);
    const schemaCount = new Map<string, number>();
    [...ok.flatMap((p) => p.schemaTypes), ...homeA.schemaTypes.filter((s) => !s.startsWith("("))].forEach((s) => schemaCount.set(s, (schemaCount.get(s) ?? 0) + 1));
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const brand = scan.domain.split(".")[0];

    const data = {
      homepage: { url: homeA.finalUrl, status: homeA.statusCode, title: homeA.title, metaDescription: homeA.metaDescription, h1: homeA.h1.slice(0, 3), wordCount: homeA.wordCount, schemaTypes: homeA.schemaTypes, loadMs: homeA.loadMs, lang: homeA.lang, internalLinks: homeA.internalLinks.length, externalLinks: homeA.externalLinks.length },
      robots: { found: robots.found, sitemapsDeclared: robots.sitemaps.length },
      sitemap: { found: sitemap.found, urls: onSite.length, withLastmod: withDates, updated30d: recent30, updated90d: recent90 },
      sections: bySection.slice(0, 15).map(([path, v]) => ({ path, pages: v.count, updated90d: v.recent90 })),
      content: {
        urls: contentUrls.length,
        // Last 12 months including empty ones, so gaps in publishing are visible.
        perMonth: Array.from({ length: 12 }, (_, i) => {
          const d = new Date();
          d.setUTCDate(1);
          d.setUTCMonth(d.getUTCMonth() - (11 - i));
          const month = d.toISOString().slice(0, 7);
          return { month, count: months.get(month) ?? 0 };
        }),
        avgWordCount: avg(content.map((p) => p.wordCount)),
        latest: [...contentUrls].filter((u) => u.lastmod).sort((a, b) => b.lastmod!.getTime() - a.lastmod!.getTime()).slice(0, 10).map((u) => ({ url: u.loc, lastmod: u.lastmod!.toISOString() })),
      },
      avgWordCount: avg(ok.map((p) => p.wordCount)),
      schemaTypes: [...schemaCount.entries()].sort((a, b) => b[1] - a[1]).map(([type, pages]) => ({ type, pages })),
      themes: topTerms([homeA.title ?? "", ...homeA.h1, ...homeA.h2, ...ok.flatMap((p) => [p.title ?? "", p.h1 ?? ""])], [brand], 20),
      pages: ok.sort((a, b) => b.wordCount - a.wordCount),
    };
    await db.siteScan.update({ where: { id }, data: { status: "COMPLETED", finishedAt: new Date(), pagesAnalyzed: ok.length + 1, sitemapUrls: onSite.length, data: JSON.parse(JSON.stringify(data)), url: homeA.finalUrl } });
  } catch (e) {
    await db.siteScan.update({ where: { id }, data: { status: "FAILED", finishedAt: new Date(), error: (e as Error).message.slice(0, 500) } });
  }
}

export async function latestScan(user: SessionUser, companyId: string, domain: string) {
  assertCompany(await getScope(user), companyId);
  return db.siteScan.findFirst({ where: { companyId, domain }, orderBy: { startedAt: "desc" } });
}

export async function getScan(user: SessionUser, id: string) {
  const s = await db.siteScan.findUnique({ where: { id } });
  if (!s) throw notFound("Scan");
  assertCompany(await getScope(user), s.companyId);
  return s;
}

/** Scans stuck in RUNNING (process restarted) are failed by the job runner. */
export const failStuckScans = () => db.siteScan.updateMany({ where: { status: "RUNNING", startedAt: { lt: new Date(Date.now() - 30 * 60_000) } }, data: { status: "FAILED", finishedAt: new Date(), error: "The scan was interrupted — run it again" } });
