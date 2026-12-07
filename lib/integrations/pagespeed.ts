import "server-only";
import { db } from "@/lib/db";
import { fetchWithRetry, ProviderError } from "./http";
import { getCredentials } from "@/lib/services/integrations";

/**
 * Google PageSpeed Insights API v5. Works without a key at a low shared quota;
 * configure an API key in Settings → Integrations for production volumes.
 * Returns lab (Lighthouse) metrics plus real-user field data (CrUX) when Google has it.
 */
export type PageSpeedResult = {
  strategy: "mobile" | "desktop";
  fetchedAt: string;
  performance: number | null; // 0-100
  seo: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  lab: { lcpMs: number | null; cls: number | null; tbtMs: number | null; fcpMs: number | null; speedIndexMs: number | null };
  field: { lcpMs: number | null; inpMs: number | null; cls: number | null; category: string | null } | null;
  opportunities: { id: string; title: string; savingsMs: number | null }[];
  source: "API";
  provider: "Google PageSpeed Insights";
};

export async function runPageSpeed(url: string, strategy: "mobile" | "desktop" = "mobile"): Promise<PageSpeedResult> {
  const creds = await getCredentials("pagespeed", null).catch(() => null);
  const qs = new URLSearchParams({ url, strategy });
  for (const c of ["performance", "seo", "accessibility", "best-practices"]) qs.append("category", c);
  if (creds?.apiKey) qs.set("key", creds.apiKey);
  const res = await fetchWithRetry("PageSpeed Insights", `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${qs}`, {}, { retries: 2, timeoutMs: 90_000 });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message ?? `HTTP ${res.status}`;
    if (creds) await db.integration.updateMany({ where: { provider: "pagespeed", companyId: null }, data: { status: res.status === 400 || res.status === 403 ? "ERROR" : undefined, lastError: msg.slice(0, 500) } });
    throw new ProviderError("PageSpeed Insights", res.status, `PageSpeed Insights: ${msg}`);
  }
  const lh = json.lighthouseResult ?? {};
  const cat = lh.categories ?? {};
  const au = lh.audits ?? {};
  const score = (k: string) => (cat[k]?.score == null ? null : Math.round(cat[k].score * 100));
  const num = (k: string) => (au[k]?.numericValue == null ? null : Math.round(au[k].numericValue * (k === "cumulative-layout-shift" ? 1000 : 1)) / (k === "cumulative-layout-shift" ? 1000 : 1));
  const fm = json.loadingExperience?.metrics;
  const field = fm
    ? {
        lcpMs: fm.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? null,
        inpMs: fm.INTERACTION_TO_NEXT_PAINT?.percentile ?? null,
        cls: fm.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile != null ? fm.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : null,
        category: json.loadingExperience?.overall_category ?? null,
      }
    : null;
  const opportunities = Object.values(au as Record<string, { id: string; title: string; details?: { type?: string; overallSavingsMs?: number }; score?: number }>)
    .filter((a) => a.details?.type === "opportunity" && (a.details.overallSavingsMs ?? 0) > 100)
    .sort((a, b) => (b.details!.overallSavingsMs ?? 0) - (a.details!.overallSavingsMs ?? 0))
    .slice(0, 6)
    .map((a) => ({ id: a.id, title: a.title, savingsMs: Math.round(a.details!.overallSavingsMs ?? 0) }));
  if (creds) await db.integration.updateMany({ where: { provider: "pagespeed", companyId: null }, data: { status: "CONNECTED", lastError: null, lastSyncedAt: new Date() } });
  return {
    strategy,
    fetchedAt: new Date().toISOString(),
    performance: score("performance"),
    seo: score("seo"),
    accessibility: score("accessibility"),
    bestPractices: score("best-practices"),
    lab: { lcpMs: num("largest-contentful-paint"), cls: num("cumulative-layout-shift"), tbtMs: num("total-blocking-time"), fcpMs: num("first-contentful-paint"), speedIndexMs: num("speed-index") },
    field,
    opportunities,
    source: "API",
    provider: "Google PageSpeed Insights",
  };
}
