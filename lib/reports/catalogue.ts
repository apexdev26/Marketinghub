// Report catalogue: the 17 categories of the requirements (§9), each a set of reusable sections (pure).

export type SectionKey = "work" | "productivity" | "onpage" | "backlinks" | "guest_posts" | "citations" | "aeo" | "keywords" | "gbp" | "reviews" | "facebook" | "ga4" | "gsc" | "meta_ads" | "google_ads" | "competitors";
export type ScopeType = "company" | "website" | "project" | "campaign" | "employee" | "all";

export const SECTIONS: Record<SectionKey, { label: string; level: "work" | "seo" | "company" }> = {
  work: { label: "Completed & pending tasks", level: "work" },
  productivity: { label: "Team productivity (employee-wise)", level: "work" },
  onpage: { label: "On-page SEO & audits", level: "seo" },
  backlinks: { label: "Backlink building", level: "seo" },
  guest_posts: { label: "Guest posting", level: "seo" },
  citations: { label: "Citation building", level: "seo" },
  keywords: { label: "Keyword rankings", level: "seo" },
  aeo: { label: "AEO (AI answer engine) visibility", level: "company" },
  gbp: { label: "Google Business Profile", level: "company" },
  reviews: { label: "Google reviews", level: "company" },
  facebook: { label: "Facebook page performance", level: "company" },
  ga4: { label: "Google Analytics (traffic & leads)", level: "company" },
  gsc: { label: "Google Search Console", level: "company" },
  meta_ads: { label: "Meta Ads", level: "company" },
  google_ads: { label: "Google Ads", level: "company" },
  competitors: { label: "Competitor analysis", level: "company" },
};
export const SECTION_KEYS = Object.keys(SECTIONS) as SectionKey[];

export const CATEGORIES: { key: string; label: string; sections: SectionKey[] }[] = [
  { key: "onpage", label: "On-page SEO report", sections: ["onpage", "work"] },
  { key: "offpage", label: "Off-page SEO report", sections: ["backlinks", "guest_posts", "citations", "work"] },
  { key: "backlinks", label: "Backlink building report", sections: ["backlinks"] },
  { key: "guest_posts", label: "Guest posting report", sections: ["guest_posts"] },
  { key: "citations", label: "Citation building report", sections: ["citations"] },
  { key: "aeo", label: "AEO performance report", sections: ["aeo"] },
  { key: "keywords", label: "Keyword ranking report", sections: ["keywords"] },
  { key: "gbp", label: "Google Business Profile report", sections: ["gbp", "reviews"] },
  { key: "reviews", label: "Google Reviews report", sections: ["reviews"] },
  { key: "facebook", label: "Facebook page performance report", sections: ["facebook"] },
  { key: "ga4", label: "Google Analytics report", sections: ["ga4"] },
  { key: "gsc", label: "Google Search Console report", sections: ["gsc"] },
  { key: "meta_ads", label: "Meta Ads report", sections: ["meta_ads"] },
  { key: "google_ads", label: "Google Ads report", sections: ["google_ads"] },
  { key: "competitors", label: "Competitor analysis report", sections: ["competitors"] },
  { key: "productivity", label: "Team productivity report", sections: ["productivity", "work"] },
  { key: "complete", label: "Complete digital marketing performance report", sections: ["ga4", "gsc", "keywords", "backlinks", "guest_posts", "citations", "onpage", "aeo", "gbp", "reviews", "facebook", "meta_ads", "google_ads", "competitors", "work", "productivity"] },
];
export const categoryByKey = (k: string) => CATEGORIES.find((c) => c.key === k);

export const SCOPES: { key: ScopeType; label: string; help: string }[] = [
  { key: "company", label: "Company", help: "Everything for one client" },
  { key: "website", label: "Website", help: "One website of a client (channel data that isn't per-site stays company-level)" },
  { key: "project", label: "Project", help: "Tasks and SEO work inside one marketing project" },
  { key: "campaign", label: "SEO campaign", help: "Off-page work of one campaign type (guest posts, directories, outreach…)" },
  { key: "employee", label: "Employee", help: "One person's tasks and SEO work" },
  { key: "all", label: "All companies", help: "Every company you can access, combined (amounts per currency)" },
];

/** Sections that make sense for a scope: employee/project/campaign reports focus on the work they can filter. */
export function sectionsForScope(scope: ScopeType, wanted: SectionKey[]) {
  if (scope === "employee") return wanted.filter((s) => SECTIONS[s].level !== "company");
  if (scope === "campaign") return wanted.filter((s) => ["backlinks", "guest_posts", "citations", "work"].includes(s));
  if (scope === "project") return wanted.filter((s) => SECTIONS[s].level !== "company" || ["work"].includes(s));
  return wanted;
}

// ── Report data shapes (stored as JSON on Report.data) ──
export type Unit = "int" | "dec" | "pct" | "money" | "pos";
export type Kpi = { label: string; value: number | null; prev?: number | null; unit?: Unit; currency?: string; invert?: boolean; note?: string };
export type Chart = { title: string; kind: "line" | "bar"; keys: { key: string; label: string }[]; points: Record<string, string | number | null>[] };
export type Table = { title: string; columns: { key: string; label: string; unit?: Unit }[]; rows: Record<string, string | number | null>[]; note?: string; total?: number };
export type SectionData = { key: SectionKey; title: string; source: string; available: boolean; empty?: string; kpis: Kpi[]; charts: Chart[]; tables: Table[]; notes: string[] };
export type ReportData = { generatedAt: string; scope: { type: ScopeType; label: string; companies: { id: string; name: string }[] }; period: { kind: string; label: string; start: string; end: string; prevStart: string; prevEnd: string }; sections: SectionData[] };
