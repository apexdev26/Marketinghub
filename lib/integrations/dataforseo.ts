import "server-only";
import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { fetchWithRetry, ProviderError } from "./http";
import { getCredentials } from "@/lib/services/integrations";

/**
 * DataForSEO v3 (https://docs.dataforseo.com). Basic auth with API login/password.
 * Used for keyword metrics (Google Ads search volume, CPC, competition), keyword difficulty,
 * keyword suggestions and live SERP rank checks. All results are stored with source = API.
 */
// TESTING ONLY: DATAFORSEO_API_BASE_OVERRIDE points every call at the mock (scripts/mock-seo.mjs). Never set in production.
const BASE = () => `${(process.env.DATAFORSEO_API_BASE_OVERRIDE ?? "https://api.dataforseo.com").replace(/\/$/, "")}/v3`;

/** Credentials from Settings → Integrations, else DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD from the server environment. */
export async function dataForSeoCredentials() {
  const c = await getCredentials("dataforseo", null);
  if (c?.login && c?.password) return { login: c.login, password: c.password };
  if (process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD) return { login: process.env.DATAFORSEO_LOGIN, password: process.env.DATAFORSEO_PASSWORD };
  return null;
}
export const dataForSeoReady = async () => !!(await dataForSeoCredentials());

async function auth() {
  const c = await dataForSeoCredentials();
  if (!c) throw badRequest("DataForSEO is not configured. A Super Admin can add the API login and password in Settings → Integrations.");
  return "Basic " + Buffer.from(`${c.login}:${c.password}`).toString("base64");
}

export const dfsPost = <T = unknown>(path: string, body: unknown[]) => post<T>(path, body);
export const dfsGet = <T = unknown>(path: string) => post<T>(path, null);

async function post<T = unknown>(path: string, body: unknown[] | null): Promise<T[]> {
  const res = await fetchWithRetry("DataForSEO", `${BASE()}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: await auth(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  const ok = res.ok && json.status_code === 20000;
  await db.integration.updateMany({
    where: { provider: "dataforseo", companyId: null },
    data: ok ? { status: "CONNECTED", lastError: null, lastSyncedAt: new Date() } : { status: res.status === 401 ? "ERROR" : undefined, lastError: String(json.status_message ?? `HTTP ${res.status}`).slice(0, 500) },
  });
  if (!ok) throw new ProviderError("DataForSEO", res.status, `DataForSEO: ${json.status_message ?? `HTTP ${res.status}`}`);
  const tasks = (json.tasks ?? []) as { status_code: number; status_message: string; result: T[] | null }[];
  const failed = tasks.find((t) => t.status_code !== 20000);
  if (failed) throw new ProviderError("DataForSEO", 400, `DataForSEO: ${failed.status_message}`);
  return tasks.flatMap((t) => t.result ?? []);
}

const loc = (location: string) => (location?.trim() ? { location_name: location.trim() } : { location_code: 2840 }); // default: United States

export type KeywordMetrics = { keyword: string; searchVolume: number | null; cpc: number | null; competition: number | null; difficulty: number | null };

export async function keywordMetrics(keywords: string[], location: string, language = "en"): Promise<KeywordMetrics[]> {
  const list = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].slice(0, 700);
  const [vol, kd] = await Promise.all([
    post<{ keyword: string; search_volume: number | null; cpc: number | null; competition_index: number | null }>("/keywords_data/google_ads/search_volume/live", [{ keywords: list, ...loc(location), language_code: language }]),
    post<{ items: { keyword: string; keyword_difficulty: number | null }[] }>("/dataforseo_labs/google/bulk_keyword_difficulty/live", [{ keywords: list.slice(0, 1000), ...loc(location), language_code: language }]).catch(() => []),
  ]);
  const kdMap = new Map(kd.flatMap((r) => r.items ?? []).map((i) => [i.keyword.toLowerCase(), i.keyword_difficulty]));
  return vol.map((v) => ({
    keyword: v.keyword,
    searchVolume: v.search_volume ?? null,
    cpc: v.cpc ?? null,
    competition: v.competition_index == null ? null : v.competition_index / 100,
    difficulty: kdMap.get(v.keyword.toLowerCase()) ?? null,
  }));
}

export async function keywordSuggestions(seed: string, location: string, language = "en", limit = 50) {
  const res = await post<{ items: { keyword: string; keyword_info?: { search_volume?: number; cpc?: number }; keyword_properties?: { keyword_difficulty?: number }; search_intent_info?: { main_intent?: string } }[] }>(
    "/dataforseo_labs/google/keyword_suggestions/live",
    [{ keyword: seed, ...loc(location), language_code: language, limit, include_seed_keyword: false }],
  );
  return res.flatMap((r) => r.items ?? []).map((i) => ({
    keyword: i.keyword,
    searchVolume: i.keyword_info?.search_volume ?? null,
    cpc: i.keyword_info?.cpc ?? null,
    difficulty: i.keyword_properties?.keyword_difficulty ?? null,
    intent: i.search_intent_info?.main_intent ?? null,
  }));
}

/**
 * Live Google organic SERP (top 100) → position of the first result on `domain`, plus the positions of any `others`
 * (competitor domains) found in the same SERP — no extra request or cost.
 */
export async function serpRank(keyword: string, domain: string, location: string, language = "en", others: string[] = []) {
  const res = await post<{ items?: { type: string; rank_absolute: number; rank_group: number; domain: string; url: string }[] }>("/serp/google/organic/live/regular", [{ keyword, ...loc(location), language_code: language, depth: 100 }]);
  const items = res.flatMap((r) => r.items ?? []).filter((i) => i.type === "organic");
  const find = (dom: string) => {
    const d = dom.replace(/^www\./, "").toLowerCase();
    return items.find((i) => i.domain?.replace(/^www\./, "").toLowerCase() === d || i.domain?.toLowerCase().endsWith(`.${d}`));
  };
  const hit = find(domain);
  const competitors = Object.fromEntries(others.map((o) => {
    const h = find(o);
    return [o, { position: h ? h.rank_group : null, url: h?.url ?? null }];
  }));
  return { position: hit ? hit.rank_group : null, url: hit?.url ?? null, checked: items.length, competitors };
}
