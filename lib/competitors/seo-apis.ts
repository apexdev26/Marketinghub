import "server-only";
import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { getCredentials } from "@/lib/services/integrations";
import { fetchWithRetry, ProviderError } from "@/lib/integrations/http";

/**
 * Direct domain metrics from Ahrefs API v3 (Site Explorer) and Semrush API (Domain Overview + Backlinks Overview).
 * Keys come from Settings → Integrations (encrypted) or AHREFS_API_KEY / SEMRUSH_API_KEY; they never reach the browser.
 * Every number is stored as that provider's API data; traffic and traffic value are the provider's own estimates.
 */
export const OVERVIEW_PROVIDERS = ["dataforseo", "ahrefs", "semrush"] as const;
export type OverviewProvider = (typeof OVERVIEW_PROVIDERS)[number];

export type DomainMetrics = {
  provider: string;
  organicKeywords: number | null;
  organicTop3: number | null;
  organicTraffic: number | null;
  organicTrafficValue: number | null;
  backlinks: number | null;
  referringDomains: number | null;
  domainRank: number | null;
  rankScale: string;
  notes: string[];
};

// TESTING ONLY: *_API_BASE_OVERRIDE routes calls to the mock (scripts/mock-seo.mjs). Never set in production.
const AHREFS = () => (process.env.AHREFS_API_BASE_OVERRIDE ?? "https://api.ahrefs.com").replace(/\/$/, "");
const SEMRUSH = () => (process.env.SEMRUSH_API_BASE_OVERRIDE ?? "https://api.semrush.com").replace(/\/$/, "");

export async function apiKey(provider: "ahrefs" | "semrush") {
  const c = await getCredentials(provider, null);
  return c?.apiKey || (provider === "ahrefs" ? process.env.AHREFS_API_KEY : process.env.SEMRUSH_API_KEY) || null;
}

const num = (v: unknown) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const today = () => new Date().toISOString().slice(0, 10);

/** Country name (company target country) → ISO code for Ahrefs and database code for Semrush. */
const COUNTRIES: Record<string, [string, string]> = {
  "united states": ["us", "us"], usa: ["us", "us"], "united kingdom": ["gb", "uk"], uk: ["gb", "uk"], canada: ["ca", "ca"], australia: ["au", "au"], india: ["in", "in"],
  germany: ["de", "de"], france: ["fr", "fr"], spain: ["es", "es"], italy: ["it", "it"], netherlands: ["nl", "nl"], brazil: ["br", "br"], ireland: ["ie", "ie"],
  "new zealand": ["nz", "nz"], singapore: ["sg", "sg"], "south africa": ["za", "za"], "united arab emirates": ["ae", "ae"], mexico: ["mx", "mx"], japan: ["jp", "jp"],
};
const country = (location: string) => COUNTRIES[location.trim().toLowerCase()] ?? null;

async function mark(provider: string, ok: boolean, error?: string) {
  await db.integration.updateMany({ where: { provider, companyId: null }, data: ok ? { status: "CONNECTED", lastError: null, lastSyncedAt: new Date() } : { lastError: (error ?? "").slice(0, 500) } });
}

// ── Ahrefs v3: Bearer key; site-explorer/{domain-rating, metrics, backlinks-stats}; date + target required ──
async function ahrefsGet<T>(key: string, path: string, params: Record<string, string>) {
  const qs = new URLSearchParams({ ...params, output: "json" });
  const res = await fetchWithRetry("Ahrefs", `${AHREFS()}/v3/site-explorer/${path}?${qs}`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    const msg = `Ahrefs: ${typeof json?.error === "string" ? json.error : `HTTP ${res.status}`}`;
    await mark("ahrefs", false, msg);
    throw new ProviderError("Ahrefs", res.status, msg);
  }
  return json;
}

export async function ahrefsOverview(domain: string, location: string): Promise<DomainMetrics> {
  const key = await apiKey("ahrefs");
  if (!key) throw badRequest("Ahrefs isn't configured. A Super Admin can add the API key in Settings → Integrations.");
  const base = { target: domain, date: today(), mode: "subdomains" };
  const c = country(location);
  const [dr, m, bl] = await Promise.all([
    ahrefsGet<{ domain_rating?: { domain_rating?: number | null } }>(key, "domain-rating", { target: domain, date: base.date }),
    ahrefsGet<{ metrics?: { org_keywords?: number; org_keywords_1_3?: number; org_traffic?: number; org_cost?: number | null } }>(key, "metrics", { ...base, ...(c ? { country: c[0] } : {}) }),
    ahrefsGet<{ metrics?: { live?: number; live_refdomains?: number } }>(key, "backlinks-stats", base),
  ]);
  await mark("ahrefs", true);
  const cost = num(m.metrics?.org_cost);
  return {
    provider: "Ahrefs API",
    organicKeywords: num(m.metrics?.org_keywords),
    organicTop3: num(m.metrics?.org_keywords_1_3),
    organicTraffic: num(m.metrics?.org_traffic),
    organicTrafficValue: cost == null ? null : Math.round(cost) / 100, // USD cents → USD
    backlinks: num(bl.metrics?.live),
    referringDomains: num(bl.metrics?.live_refdomains),
    // Ahrefs returns DR with decimals; it is shown (and stored) as a whole number, like in Ahrefs itself.
    domainRank: num(dr.domain_rating?.domain_rating) == null ? null : Math.round(num(dr.domain_rating?.domain_rating)!),
    rankScale: "Ahrefs Domain Rating (0–100)",
    notes: c ? [`Organic metrics for ${location} (Ahrefs country ${c[0].toUpperCase()}).`] : ["Organic metrics are Ahrefs' all-country totals (no supported target country set on the company)."],
  };
}

// ── Semrush: key in the query string; semicolon-separated text with a header row; errors start with "ERROR" ──
async function semrushGet(key: string, url: string): Promise<Record<string, string> | null> {
  const res = await fetchWithRetry("Semrush", url.replace("__KEY__", encodeURIComponent(key)));
  const text = (await res.text().catch(() => "")).trim();
  if (/^ERROR\b/i.test(text)) {
    if (/NOTHING FOUND/i.test(text)) return null; // the domain has no data in this database — not a failure
    const msg = `Semrush: ${text.slice(0, 200)}`;
    await mark("semrush", false, msg);
    throw new ProviderError("Semrush", res.status >= 400 ? res.status : 400, msg);
  }
  if (!res.ok) {
    const msg = `Semrush: HTTP ${res.status}`;
    await mark("semrush", false, msg);
    throw new ProviderError("Semrush", res.status, msg);
  }
  const [head, row] = text.split(/\r?\n/);
  if (!head || !row) return null;
  const cols = head.split(";").map((h) => h.trim());
  const vals = row.split(";");
  return Object.fromEntries(cols.map((h, i) => [h, (vals[i] ?? "").trim()]));
}

export async function semrushOverview(domain: string, location: string): Promise<DomainMetrics> {
  const key = await apiKey("semrush");
  if (!key) throw badRequest("Semrush isn't configured. A Super Admin can add the API key in Settings → Integrations.");
  const c = country(location);
  const database = c?.[1] ?? "us";
  const [rank, bl] = await Promise.all([
    semrushGet(key, `${SEMRUSH()}/?type=domain_rank&key=__KEY__&domain=${encodeURIComponent(domain)}&database=${database}&export_columns=Dn,Rk,Or,Ot,Oc`),
    semrushGet(key, `${SEMRUSH()}/analytics/v1/?type=backlinks_overview&key=__KEY__&target=${encodeURIComponent(domain)}&target_type=root_domain&export_columns=ascore,total,domains_num`),
  ]);
  await mark("semrush", true);
  // Columns are read by their header names (Semrush returns readable names for the export_columns codes).
  const pick = (r: Record<string, string> | null, ...names: string[]) => {
    if (!r) return null;
    const k = Object.keys(r).find((h) => names.some((n) => h.toLowerCase() === n.toLowerCase()));
    return k ? num(r[k]) : null;
  };
  return {
    provider: "Semrush API",
    organicKeywords: pick(rank, "Organic Keywords", "Or"),
    organicTop3: null,
    organicTraffic: pick(rank, "Organic Traffic", "Ot"),
    organicTrafficValue: pick(rank, "Organic Cost", "Oc"),
    backlinks: pick(bl, "total"),
    referringDomains: pick(bl, "domains_num"),
    domainRank: pick(bl, "ascore"),
    rankScale: "Semrush Authority Score (0–100)",
    notes: [rank ? `Organic metrics from the Semrush "${database}" database${c ? "" : " (default — no supported target country set on the company)"}.` : `Semrush has no organic data for ${domain} in the "${database}" database.`],
  };
}

export async function overviewReady() {
  const [ahrefs, semrush] = await Promise.all([apiKey("ahrefs"), apiKey("semrush")]);
  return { ahrefs: !!ahrefs, semrush: !!semrush };
}
