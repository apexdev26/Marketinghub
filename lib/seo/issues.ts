// Audit issue catalogue — labels, severity and how-to-fix guidance (shared by crawler and UI).
export type Severity = "error" | "warning" | "notice";

export const ISSUE_TYPES: Record<string, { label: string; severity: Severity; group: string; fix: string }> = {
  http_error: { label: "Pages returning 4xx/5xx", severity: "error", group: "Crawlability", fix: "Restore the page or 301-redirect it to the closest relevant URL, and update internal links." },
  broken_internal_link: { label: "Broken internal links", severity: "error", group: "Links", fix: "Update or remove links pointing to pages that return errors." },
  broken_external_link: { label: "Broken external links", severity: "warning", group: "Links", fix: "Replace or remove outbound links to pages that no longer exist." },
  redirect: { label: "Internal links to redirects", severity: "notice", group: "Links", fix: "Link directly to the final destination URL." },
  redirect_chain: { label: "Redirect chains (2+ hops)", severity: "warning", group: "Crawlability", fix: "Collapse chains into a single 301 to the final URL." },
  missing_title: { label: "Missing title tag", severity: "error", group: "Metadata", fix: "Add a unique, descriptive <title> of 30–60 characters." },
  duplicate_title: { label: "Duplicate titles", severity: "warning", group: "Metadata", fix: "Give every indexable page a unique title." },
  title_length: { label: "Title too long or short", severity: "notice", group: "Metadata", fix: "Keep titles roughly 30–60 characters so they aren't truncated." },
  missing_meta_description: { label: "Missing meta description", severity: "warning", group: "Metadata", fix: "Write a compelling 70–160 character meta description." },
  duplicate_meta_description: { label: "Duplicate meta descriptions", severity: "warning", group: "Metadata", fix: "Write a unique meta description for each page." },
  missing_h1: { label: "Missing H1", severity: "warning", group: "Content", fix: "Add one H1 that states the page topic." },
  multiple_h1: { label: "Multiple H1 headings", severity: "notice", group: "Content", fix: "Use a single H1; demote others to H2." },
  missing_alt: { label: "Images missing ALT text", severity: "warning", group: "Images", fix: "Add descriptive ALT text to meaningful images (empty alt only for decorative ones)." },
  noindex: { label: "Noindex pages", severity: "warning", group: "Indexability", fix: "Confirm these pages should be excluded from search; remove noindex if not." },
  canonical_mismatch: { label: "Canonical points elsewhere", severity: "notice", group: "Indexability", fix: "Make sure the canonical points to the preferred version of this content." },
  missing_canonical: { label: "Missing canonical tag", severity: "notice", group: "Indexability", fix: "Add a self-referencing canonical tag." },
  no_viewport: { label: "Not mobile-friendly (no viewport)", severity: "error", group: "Mobile", fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' },
  thin_content: { label: "Thin content (<300 words)", severity: "notice", group: "Content", fix: "Expand content to fully answer the searcher's intent, or consolidate pages." },
  slow_response: { label: "Slow server response (>3s)", severity: "warning", group: "Performance", fix: "Investigate hosting, caching and server-side rendering time." },
  invalid_schema: { label: "Invalid structured data", severity: "warning", group: "Schema", fix: "Fix the JSON-LD syntax and validate with Google's Rich Results Test." },
  missing_lang: { label: "Missing html lang", severity: "notice", group: "Content", fix: 'Declare the page language, e.g. <html lang="en">.' },
  robots_missing: { label: "robots.txt not found", severity: "notice", group: "Crawlability", fix: "Publish a robots.txt that references your XML sitemap." },
  robots_blocks_all: { label: "robots.txt blocks all crawlers", severity: "error", group: "Crawlability", fix: "Remove `Disallow: /` for User-agent: * unless the site must stay hidden." },
  sitemap_missing: { label: "XML sitemap not found", severity: "warning", group: "Sitemap", fix: "Create an XML sitemap and reference it in robots.txt and Search Console." },
  sitemap_invalid: { label: "XML sitemap invalid", severity: "error", group: "Sitemap", fix: "Fix the sitemap so it returns 200 with valid XML <urlset>/<sitemapindex>." },
  sitemap_bad_url: { label: "Sitemap lists non-indexable URLs", severity: "warning", group: "Sitemap", fix: "Only list canonical, indexable 200 URLs in the sitemap." },
  poor_performance: { label: "Low PageSpeed performance score", severity: "warning", group: "Performance", fix: "Act on the PageSpeed opportunities (images, render-blocking resources, JS)." },
  poor_cwv: { label: "Core Web Vitals failing (field data)", severity: "error", group: "Performance", fix: "Improve LCP (<2.5s), INP (<200ms) and CLS (<0.1) for real users." },
};

export const issueLabel = (t: string) => ISSUE_TYPES[t]?.label ?? t;
