// On-page HTML analysis (shared by the page analyzer, crawler and link verifier).
import * as cheerio from "cheerio";

export type LinkInfo = { href: string; text: string; rel: string[]; internal: boolean };

export type PageAnalysis = {
  url: string;
  statusCode: number;
  finalUrl: string;
  redirects: string[];
  loadMs: number;
  contentType: string | null;
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  h1: string[];
  h2: string[];
  h3: string[];
  canonical: string | null;
  robotsMeta: string | null;
  noindex: boolean;
  xRobotsTag: string | null;
  viewport: boolean;
  lang: string | null;
  wordCount: number;
  images: number;
  imagesMissingAlt: string[];
  internalLinks: LinkInfo[];
  externalLinks: LinkInfo[];
  schemaTypes: string[];
  hreflang: string[];
  ogTitle: string | null;
  urlLength: number;
  htmlBytes: number;
};

export function analyzeHtml(html: string, meta: { url: string; finalUrl: string; statusCode: number; redirects: string[]; loadMs: number; headers?: Headers }): PageAnalysis {
  const $ = cheerio.load(html);
  const base = new URL(meta.finalUrl);
  const host = base.hostname.replace(/^www\./, "");
  const text = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

  const title = text($("head > title").first().text()) || null;
  const metaDescription = text($('meta[name="description" i]').attr("content")) || null;
  const robotsMeta = $('meta[name="robots" i]').attr("content") ?? null;
  const xRobotsTag = meta.headers?.get("x-robots-tag") ?? null;
  const canonicalRaw = $('link[rel="canonical" i]').attr("href");
  let canonical: string | null = null;
  try {
    canonical = canonicalRaw ? new URL(canonicalRaw, base).toString() : null;
  } catch {
    canonical = canonicalRaw ?? null;
  }

  const links: LinkInfo[] = [];
  $("a[href]").each((_, el) => {
    const raw = $(el).attr("href")!.trim();
    if (!raw || raw.startsWith("#") || /^(mailto|tel|javascript|data):/i.test(raw)) return;
    try {
      const u = new URL(raw, base);
      if (!["http:", "https:"].includes(u.protocol)) return;
      u.hash = "";
      links.push({
        href: u.toString(),
        text: text($(el).text()).slice(0, 200) || text($(el).find("img").attr("alt")).slice(0, 200),
        rel: ($(el).attr("rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean),
        internal: u.hostname.replace(/^www\./, "") === host,
      });
    } catch {
      /* ignore malformed */
    }
  });

  const images = $("img");
  const imagesMissingAlt: string[] = [];
  images.each((_, el) => {
    const alt = $(el).attr("alt");
    if (alt === undefined || alt.trim() === "") {
      const src = $(el).attr("src") ?? $(el).attr("data-src") ?? "";
      if (src) imagesMissingAlt.push(src.slice(0, 300));
    }
  });

  const schemaTypes = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const walk = (n: unknown) => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (n && typeof n === "object") {
          const t = (n as Record<string, unknown>)["@type"];
          if (typeof t === "string") schemaTypes.add(t);
          if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && schemaTypes.add(x));
          const g = (n as Record<string, unknown>)["@graph"];
          if (g) walk(g);
        }
      };
      walk(JSON.parse($(el).contents().text()));
    } catch {
      schemaTypes.add("(invalid JSON-LD)");
    }
  });
  $("[itemtype]").each((_, el) => {
    const t = $(el).attr("itemtype")!.split("/").pop();
    if (t) schemaTypes.add(t);
  });

  $("script, style, noscript, template, svg").remove();
  const bodyText = text($("body").text());

  return {
    url: meta.url,
    statusCode: meta.statusCode,
    finalUrl: meta.finalUrl,
    redirects: meta.redirects,
    loadMs: meta.loadMs,
    contentType: meta.headers?.get("content-type") ?? null,
    title,
    titleLength: title?.length ?? 0,
    metaDescription,
    metaDescriptionLength: metaDescription?.length ?? 0,
    h1: $("h1").map((_, el) => text($(el).text())).get().filter(Boolean).slice(0, 20),
    h2: $("h2").map((_, el) => text($(el).text())).get().filter(Boolean).slice(0, 50),
    h3: $("h3").map((_, el) => text($(el).text())).get().filter(Boolean).slice(0, 50),
    canonical,
    robotsMeta,
    noindex: /noindex/i.test(robotsMeta ?? "") || /noindex/i.test(xRobotsTag ?? ""),
    xRobotsTag,
    viewport: $('meta[name="viewport" i]').length > 0,
    lang: $("html").attr("lang") ?? null,
    wordCount: bodyText ? bodyText.split(" ").length : 0,
    images: images.length,
    imagesMissingAlt,
    internalLinks: links.filter((l) => l.internal),
    externalLinks: links.filter((l) => !l.internal),
    schemaTypes: [...schemaTypes],
    hreflang: $('link[rel="alternate" i][hreflang]').map((_, el) => $(el).attr("hreflang")!).get(),
    ogTitle: $('meta[property="og:title" i]').attr("content") ?? null,
    urlLength: meta.finalUrl.length,
    htmlBytes: html.length,
  };
}

export type Recommendation = { key: string; severity: "error" | "warning" | "ok"; message: string };

/** Rule-based on-page recommendations (deterministic; AI suggestions arrive in Phase 6). */
export function recommend(a: PageAnalysis, targetKeyword?: string | null): Recommendation[] {
  const r: Recommendation[] = [];
  const kw = targetKeyword?.toLowerCase().trim();
  const has = (s?: string | null) => !!kw && !!s && s.toLowerCase().includes(kw);
  const add = (key: string, ok: boolean, okMsg: string, badMsg: string, sev: "error" | "warning" = "warning") => r.push({ key, severity: ok ? "ok" : sev, message: ok ? okMsg : badMsg });

  if (a.statusCode >= 400) r.push({ key: "status", severity: "error", message: `Page returns HTTP ${a.statusCode}` });
  if (a.redirects.length) r.push({ key: "redirect", severity: "warning", message: `URL redirects (${a.redirects.length} hop${a.redirects.length > 1 ? "s" : ""}) to ${a.finalUrl}; link to the final URL directly` });
  add("title", !!a.title && a.titleLength >= 30 && a.titleLength <= 60, `Title length is good (${a.titleLength} chars)`, a.title ? `Title is ${a.titleLength} chars; aim for 30–60` : "Missing <title> tag", a.title ? "warning" : "error");
  if (kw) add("title-kw", has(a.title), "Target keyword appears in the title", "Add the target keyword to the title");
  add("meta", !!a.metaDescription && a.metaDescriptionLength >= 70 && a.metaDescriptionLength <= 160, `Meta description length is good (${a.metaDescriptionLength} chars)`, a.metaDescription ? `Meta description is ${a.metaDescriptionLength} chars; aim for 70–160` : "Missing meta description", a.metaDescription ? "warning" : "error");
  if (kw) add("meta-kw", has(a.metaDescription), "Target keyword appears in the meta description", "Mention the target keyword in the meta description");
  add("h1", a.h1.length === 1, "Exactly one H1", a.h1.length === 0 ? "Missing H1 heading" : `${a.h1.length} H1 headings; use exactly one`, a.h1.length === 0 ? "error" : "warning");
  if (kw) add("h1-kw", a.h1.some((h) => has(h)), "Target keyword appears in the H1", "Include the target keyword in the H1");
  add("h2", a.h2.length > 0, `${a.h2.length} H2 subheadings`, "No H2 subheadings; structure content with H2/H3");
  if (kw) {
    const slug = a.finalUrl.toLowerCase();
    add("url-kw", kw.split(/\s+/).every((w) => slug.includes(w)), "Keyword words appear in the URL", "Consider a URL slug containing the keyword");
  }
  add("url-len", a.urlLength <= 100, "URL length is reasonable", `URL is long (${a.urlLength} chars)`);
  add("alt", a.imagesMissingAlt.length === 0, a.images ? "All images have ALT text" : "No images on the page", `${a.imagesMissingAlt.length} of ${a.images} images are missing ALT text`);
  add("canonical", !!a.canonical, a.canonical === a.finalUrl ? "Self-referencing canonical present" : `Canonical points to ${a.canonical}`, "No canonical tag");
  add("indexable", !a.noindex, "Page is indexable", "Page has noindex — it will not appear in search", "error");
  add("viewport", a.viewport, "Mobile viewport meta tag present", "Missing viewport meta tag (mobile-friendliness)", "error");
  add("schema", a.schemaTypes.length > 0, `Structured data: ${a.schemaTypes.join(", ")}`, "No structured data (schema.org) found");
  add("internal", a.internalLinks.length >= 3, `${a.internalLinks.length} internal links`, `Only ${a.internalLinks.length} internal links; link to related pages`);
  add("content", a.wordCount >= 300, `${a.wordCount} words of content`, `Thin content (${a.wordCount} words)`);
  add("lang", !!a.lang, `Language declared (${a.lang})`, "Missing <html lang> attribute");
  return r;
}
