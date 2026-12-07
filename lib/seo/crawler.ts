import "server-only";
import * as cheerio from "cheerio";
import { db } from "@/lib/db";
import { safeFetch, FetchBlockedError } from "@/lib/net/safe-fetch";
import { analyzeHtml, type PageAnalysis } from "./analyzer";
import { ISSUE_TYPES } from "./issues";
import { runPageSpeed, type PageSpeedResult } from "@/lib/integrations/pagespeed";

type Issue = { type: string; url: string; detail?: string };
const CONCURRENCY = 4;
const TRACKING = /^(utm_|gclid|fbclid|mc_|_hs|ref$)/i;

function normalize(u: string) {
  const url = new URL(u);
  url.hash = "";
  [...url.searchParams.keys()].forEach((k) => TRACKING.test(k) && url.searchParams.delete(k));
  return url.toString();
}

const sameSite = (a: URL, b: URL) => a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "");

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

/** robots.txt: Disallow rules for User-agent * and Sitemap entries. */
export async function readRobots(origin: URL) {
  try {
    const r = await safeFetch(new URL("/robots.txt", origin).toString(), { timeoutMs: 10000, maxBytes: 500_000, accept: "text/plain" });
    if (r.status !== 200) return { found: false, disallow: [] as string[], sitemaps: [] as string[], blocksAll: false };
    const disallow: string[] = [];
    const sitemaps: string[] = [];
    let applies = false;
    for (const line of r.body.split(/\r?\n/)) {
      const [k, ...rest] = line.split(":");
      const key = k?.trim().toLowerCase();
      const val = rest.join(":").split("#")[0].trim();
      if (key === "user-agent") applies = val === "*";
      else if (key === "disallow" && applies && val) disallow.push(val);
      else if (key === "sitemap" && val) sitemaps.push(val);
    }
    return { found: true, disallow, sitemaps, blocksAll: disallow.includes("/") };
  } catch {
    return { found: false, disallow: [], sitemaps: [], blocksAll: false };
  }
}

export const allowed = (path: string, disallow: string[]) => !disallow.some((d) => (d.endsWith("$") ? path === d.slice(0, -1) : path.startsWith(d.replace(/\*.*$/, ""))));

/** XML sitemap (index aware, one level deep). */
async function readSitemaps(origin: URL, declared: string[]) {
  const candidates = declared.length ? declared.slice(0, 5) : [new URL("/sitemap.xml", origin).toString()];
  const urls = new Set<string>();
  const report: { url: string; status: number | null; valid: boolean; urls: number; error?: string }[] = [];
  const queue = [...candidates];
  for (let n = 0; queue.length && n < 10; n++) {
    const sm = queue.shift()!;
    try {
      const r = await safeFetch(sm, { timeoutMs: 15000, maxBytes: 10_000_000, accept: "application/xml,text/xml" });
      const $ = cheerio.load(r.body, { xml: true });
      const isIndex = $("sitemapindex").length > 0;
      const isSet = $("urlset").length > 0;
      const locs = $("loc").map((_, el) => $(el).text().trim()).get();
      report.push({ url: sm, status: r.status, valid: r.status === 200 && (isIndex || isSet), urls: isSet ? locs.length : 0 });
      if (isIndex) locs.slice(0, 5).forEach((l) => queue.push(l));
      else locs.forEach((l) => urls.add(l));
    } catch (e) {
      report.push({ url: sm, status: null, valid: false, urls: 0, error: (e as Error).message });
    }
  }
  return { urls: [...urls], report, found: report.some((r) => r.status === 200) };
}

export async function runAudit(auditId: string) {
  const audit = await db.seoAudit.findUnique({ where: { id: auditId }, include: { website: { include: { company: { select: { id: true, managerId: true, name: true } } } } } });
  if (!audit || audit.status === "RUNNING" || audit.status === "COMPLETED") return;
  await db.seoAudit.update({ where: { id: auditId }, data: { status: "RUNNING", startedAt: new Date() } });
  const site = audit.website;
  const issues: Issue[] = [];
  const add = (type: string, url: string, detail?: string) => issues.push({ type, url, detail: detail?.slice(0, 1000) });

  try {
    const start = new URL(site.url);
    const robots = await readRobots(start);
    if (!robots.found) add("robots_missing", new URL("/robots.txt", start).toString());
    if (robots.blocksAll) add("robots_blocks_all", new URL("/robots.txt", start).toString());
    const sitemap = await readSitemaps(start, robots.sitemaps);
    if (!sitemap.found) add("sitemap_missing", new URL("/sitemap.xml", start).toString());
    sitemap.report.filter((r) => r.status === 200 && !r.valid).forEach((r) => add("sitemap_invalid", r.url, "Not a valid <urlset> or <sitemapindex>"));

    // Crawl (BFS from the homepage, seeded with sitemap URLs on the same host)
    const max = Math.min(Math.max(audit.maxPages, 1), 500);
    const seen = new Set<string>();
    const queue: { url: string; depth: number }[] = [];
    const enqueue = (u: string, depth: number) => {
      try {
        const n = normalize(u);
        const nu = new URL(n);
        if (!sameSite(nu, start) || seen.has(n) || !allowed(nu.pathname, robots.disallow)) return;
        if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|mp3|docx?|xlsx?|pptx?|css|js|xml|json|ico)$/i.test(nu.pathname)) return;
        seen.add(n);
        queue.push({ url: n, depth });
      } catch {
        /* skip */
      }
    };
    enqueue(start.toString(), 0);
    sitemap.urls.slice(0, max).forEach((u) => enqueue(u, 1));

    type Stub = { url: string; statusCode: number; error: string; loadMs: number; redirects: string[]; finalUrl: string; redirect?: boolean };
    const pages = new Map<string, PageAnalysis | Stub>();
    const linkSources = new Map<string, Set<string>>(); // target → pages linking to it
    const external = new Map<string, Set<string>>();
    const depthOf = new Map<string, number>();

    while (queue.length && pages.size < max) {
      const batch = queue.splice(0, Math.min(CONCURRENCY * 2, max - pages.size));
      await pool(batch, CONCURRENCY, async ({ url, depth }) => {
        depthOf.set(url, depth);
        try {
          const r = await safeFetch(url, { timeoutMs: 20000 });
          // Redirects: record the requested URL as a 3xx entry and analyse the destination once, under its own URL.
          let pageUrl = url;
          if (r.redirects.length) {
            pages.set(url, { url, statusCode: r.firstStatus, error: `Redirects to ${r.url}`, loadMs: r.ms, redirects: r.redirects, finalUrl: r.url, redirect: true });
            let finalKey: string;
            try {
              finalKey = normalize(r.url);
            } catch {
              return;
            }
            if (!sameSite(new URL(finalKey), start) || pages.has(finalKey) || (seen.has(finalKey) && queue.some((q) => q.url === finalKey))) return;
            seen.add(finalKey);
            depthOf.set(finalKey, depth);
            pageUrl = finalKey;
          }
          const ct = r.headers.get("content-type") ?? "";
          if (!ct.includes("html") && r.status < 400) {
            pages.set(pageUrl, { url: pageUrl, statusCode: r.status, error: `Non-HTML (${ct.split(";")[0]})`, loadMs: r.ms, redirects: [], finalUrl: r.url });
            return;
          }
          const a = analyzeHtml(r.body, { url: pageUrl, finalUrl: r.url, statusCode: r.status, redirects: [], loadMs: r.ms, headers: r.headers });
          pages.set(pageUrl, a);
          url = pageUrl;
          if (r.status < 400 && !a.noindex) {
            for (const l of a.internalLinks) {
              if (!linkSources.has(l.href)) linkSources.set(l.href, new Set());
              linkSources.get(l.href)!.add(url);
              if (depth < 10) enqueue(l.href, depth + 1);
            }
          }
          for (const l of a.externalLinks) {
            if (!external.has(l.href)) external.set(l.href, new Set());
            external.get(l.href)!.add(url);
          }
        } catch (e) {
          pages.set(url, { url, statusCode: 0, error: e instanceof FetchBlockedError ? `Blocked: ${e.message}` : (e as Error).message, loadMs: 0, redirects: [], finalUrl: url });
        }
      });
      await db.seoAudit.update({ where: { id: auditId }, data: { pagesCrawled: pages.size } });
    }

    if (pages.size === 1 && [...pages.values()][0].statusCode === 0) {
      throw new Error(`Could not fetch ${site.url}: ${(([...pages.values()][0]) as { error: string }).error}`);
    }

    // Per-page checks
    const titles = new Map<string, string[]>();
    const metas = new Map<string, string[]>();
    for (const [url, p] of pages) {
      if ("error" in p) {
        if (p.redirect) {
          if (p.redirects.length > 1) add("redirect_chain", url, [url, ...p.redirects].join(" → "));
        } else if (p.statusCode >= 400 || p.statusCode === 0) add("http_error", url, p.error);
        continue;
      }
      if (p.statusCode >= 400) {
        add("http_error", url, `HTTP ${p.statusCode}`);
        continue;
      }
      if (p.noindex) add("noindex", url, p.robotsMeta ?? p.xRobotsTag ?? "noindex");
      if (!p.title) add("missing_title", url);
      else {
        if (p.titleLength < 30 || p.titleLength > 60) add("title_length", url, `${p.titleLength} chars: ${p.title}`);
        if (!p.noindex) titles.set(p.title, [...(titles.get(p.title) ?? []), url]);
      }
      if (!p.metaDescription) add("missing_meta_description", url);
      else if (!p.noindex) metas.set(p.metaDescription, [...(metas.get(p.metaDescription) ?? []), url]);
      if (p.h1.length === 0) add("missing_h1", url);
      if (p.h1.length > 1) add("multiple_h1", url, `${p.h1.length} H1s`);
      if (p.imagesMissingAlt.length) add("missing_alt", url, `${p.imagesMissingAlt.length} image(s): ${p.imagesMissingAlt.slice(0, 5).join(", ")}`);
      if (!p.canonical) add("missing_canonical", url);
      else {
        let canon: string | null = null;
        try {
          canon = normalize(p.canonical);
        } catch {
          /* invalid canonical URL */
        }
        if (canon === null) add("canonical_mismatch", url, `Invalid canonical URL: "${p.canonical.slice(0, 200)}"`);
        else if (canon !== normalize(p.finalUrl)) add("canonical_mismatch", url, `→ ${p.canonical}`);
      }
      if (!p.viewport) add("no_viewport", url);
      if (p.wordCount < 300 && !p.noindex) add("thin_content", url, `${p.wordCount} words`);
      if (p.loadMs > 3000) add("slow_response", url, `${p.loadMs} ms`);
      if (p.schemaTypes.includes("(invalid JSON-LD)")) add("invalid_schema", url);
      if (!p.lang) add("missing_lang", url);
    }
    for (const [t, urls] of titles) if (urls.length > 1) urls.forEach((u) => add("duplicate_title", u, `"${t}" used on ${urls.length} pages`));
    for (const [, urls] of metas) if (urls.length > 1) urls.forEach((u) => add("duplicate_meta_description", u, `Shared by ${urls.length} pages`));

    // Broken internal links and links to redirects (targets we crawled)
    for (const [target, sources] of linkSources) {
      let key: string;
      try {
        key = normalize(target);
      } catch {
        continue;
      }
      const p = pages.get(key);
      if (!p) continue;
      // A link to a redirect that ends in an error is still a broken link.
      const dest = p.redirects.length ? pages.get((() => { try { return normalize(p.finalUrl); } catch { return p.finalUrl; } })()) : p;
      const status = dest && !(dest as Stub).redirect ? dest.statusCode : p.statusCode;
      if (status >= 400 || status === 0) sources.forEach((s) => add("broken_internal_link", s, `Links to ${target} (${status || "unreachable"})`));
      else if (p.redirects.length) sources.forEach((s) => add("redirect", s, `Links to ${target} → ${p.finalUrl}`));
    }

    // Broken external links (sample of up to 100 unique URLs). 401/403/429 are treated as "unverifiable", not broken.
    const ext = [...external.keys()].slice(0, 100);
    await pool(ext, CONCURRENCY, async (href) => {
      try {
        let r = await safeFetch(href, { method: "HEAD", timeoutMs: 10000 });
        if (r.status === 405 || r.status === 501) r = await safeFetch(href, { timeoutMs: 10000, maxBytes: 50_000 });
        if ([404, 410].includes(r.status) || r.status >= 500) external.get(href)!.forEach((s) => add("broken_external_link", s, `${href} (HTTP ${r.status})`));
      } catch (e) {
        if (!(e instanceof FetchBlockedError) && /ENOTFOUND|getaddrinfo/i.test(String((e as Error & { cause?: Error }).cause ?? e))) external.get(href)!.forEach((s) => add("broken_external_link", s, `${href} (domain not found)`));
      }
    });

    // Sitemap entries that are not indexable 200 pages
    for (const u of sitemap.urls) {
      const p = pages.get((() => { try { return normalize(u); } catch { return u; } })());
      if (p && (p.statusCode >= 300 || ("noindex" in p && p.noindex))) add("sitemap_bad_url", u, "error" in p ? p.error : p.statusCode >= 300 ? `HTTP ${p.statusCode}` : "noindex");
    }

    // PageSpeed (homepage, mobile)
    let pageSpeed: PageSpeedResult | { error: string } | null = null;
    try {
      pageSpeed = await runPageSpeed(start.toString(), "mobile");
      if (pageSpeed.performance != null && pageSpeed.performance < 50) add("poor_performance", start.toString(), `Mobile performance ${pageSpeed.performance}/100`);
      if (pageSpeed.field?.category === "SLOW") add("poor_cwv", start.toString(), `LCP ${pageSpeed.field.lcpMs ?? "?"}ms · INP ${pageSpeed.field.inpMs ?? "?"}ms · CLS ${pageSpeed.field.cls ?? "?"}`);
    } catch (e) {
      pageSpeed = { error: (e as Error).message };
    }

    // Score & summary
    const counts: Record<string, number> = {};
    issues.forEach((i) => (counts[i.type] = (counts[i.type] ?? 0) + 1));
    const sev = { error: 0, warning: 0, notice: 0 };
    issues.forEach((i) => sev[ISSUE_TYPES[i.type]?.severity ?? "notice"]++);
    const okPages = [...pages.values()].filter((p) => p.statusCode >= 200 && p.statusCode < 300).length;
    // Health score: average weighted issues per crawled page (errors 10, warnings 4, notices 1) → 0-100.
    const weighted = sev.error * 10 + sev.warning * 4 + sev.notice;
    const score = Math.max(0, Math.round(100 - Math.min(100, (weighted / Math.max(1, pages.size)) * 2.5)));
    const statusBuckets: Record<string, number> = {};
    for (const p of pages.values()) {
      const b = p.statusCode === 0 ? "failed" : `${String(p.statusCode)[0]}xx`;
      statusBuckets[b] = (statusBuckets[b] ?? 0) + 1;
    }

    await db.$transaction([
      db.seoAuditPage.createMany({
        data: [...pages.values()].map((p) => ({
          auditId,
          url: p.url,
          statusCode: p.statusCode || null,
          redirectTo: p.redirects.length ? p.finalUrl : null,
          depth: depthOf.get(p.url) ?? 0,
          loadMs: p.loadMs,
          ...("error" in p
            ? {}
            : { title: p.title, metaDescription: p.metaDescription?.slice(0, 1000), h1Count: p.h1.length, wordCount: p.wordCount, canonical: p.canonical, noindex: p.noindex, imagesMissingAlt: p.imagesMissingAlt.length, internalLinks: p.internalLinks.length, externalLinks: p.externalLinks.length }),
        })),
      }),
      db.seoAuditIssue.createMany({ data: issues.slice(0, 20000).map((i) => ({ auditId, type: i.type, severity: ISSUE_TYPES[i.type]?.severity ?? "notice", url: i.url, detail: i.detail })) }),
      db.seoAudit.update({
        where: { id: auditId },
        data: {
          status: "COMPLETED",
          finishedAt: new Date(),
          pagesCrawled: pages.size,
          score,
          summary: JSON.parse(JSON.stringify({ counts, severity: sev, okPages, statusBuckets, robots, sitemap: { found: sitemap.found, urls: sitemap.urls.length, files: sitemap.report }, pageSpeed, externalChecked: ext.length, truncated: queue.length > 0 })),
        },
      }),
    ]);

    const recipients = [...new Set([audit.triggeredById, site.company.managerId].filter((x): x is string => !!x))];
    if (recipients.length) {
      await db.notification.createMany({
        data: recipients.map((userId) => ({
          userId,
          companyId: site.company.id,
          type: sev.error > 0 ? ("WEBSITE_ERROR" as const) : ("REPORT_READY" as const),
          title: `SEO audit finished: ${site.url} — score ${score}/100`,
          body: `${pages.size} pages · ${sev.error} errors · ${sev.warning} warnings · ${sev.notice} notices`,
          link: `/seo/audits/${auditId}`,
        })),
      });
    }
  } catch (e) {
    await db.seoAudit.update({ where: { id: auditId }, data: { status: "FAILED", finishedAt: new Date(), error: (e as Error).message.slice(0, 1000) } });
    if (audit.triggeredById) {
      await db.notification.create({ data: { userId: audit.triggeredById, companyId: site.company.id, type: "WEBSITE_ERROR", title: `SEO audit failed: ${site.url}`, body: (e as Error).message.slice(0, 300), link: `/seo/audits/${auditId}` } });
    }
  }
}

/** Fire-and-forget start (self-hosted Node keeps running it); the job runner recovers stuck/queued audits. */
export function startAudit(auditId: string) {
  runAudit(auditId).catch((e) => console.error("[audit] crashed", e));
}
