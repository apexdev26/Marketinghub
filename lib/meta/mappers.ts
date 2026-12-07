// Pure mappers for Meta Graph / Marketing API responses (unit-tested in tests/units.test.ts).

/**
 * Page insights day values carry `end_time` = the END of the reporting day in Pacific time
 * (e.g. "2026-11-02T08:00:00+0000" is the value for 1 Nov). Return the calendar day the value covers.
 */
export function insightDay(endTime: string): string {
  // One second before the end-of-day midnight is still inside the covered day — DST-safe (days are 23/25 h long twice a year).
  const t = new Date(new Date(endTime).getTime() - 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

export type InsightSeries = { name: string; period?: string; values?: { value: unknown; end_time?: string }[] };
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (typeof v === "object") {
    // breakdown objects (e.g. { "link clicks": 4, "other clicks": 9 }) — summed only when every value is numeric
    const vals = Object.values(v as Record<string, unknown>).map(num);
    return vals.length && vals.every((x) => x != null) ? (vals as number[]).reduce((a, b) => a + b, 0) : null;
  }
  return null;
};

export type PageDay = { reach?: number | null; impressions?: number | null; engagement?: number | null; followers?: number | null; newFollowers?: number | null; pageViews?: number | null; videoViews?: number | null; linkClicks?: number | null };

/** Merge day series into one row per calendar day; `field` maps a Meta metric name to our column. */
export function mapPageInsights(series: InsightSeries[], field: Record<string, keyof PageDay>) {
  const days = new Map<string, PageDay>();
  for (const s of series) {
    const col = field[s.name];
    if (!col || (s.period && s.period !== "day")) continue;
    for (const v of s.values ?? []) {
      if (!v.end_time) continue;
      const d = insightDay(v.end_time);
      const row = days.get(d) ?? {};
      row[col] = num(v.value);
      days.set(d, row);
    }
  }
  return days;
}

export type RawPost = {
  id: string;
  message?: string;
  created_time?: string;
  permalink_url?: string;
  shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
  attachments?: { data?: { media_type?: string }[] };
};

export function mapPost(p: RawPost) {
  return {
    externalId: p.id,
    caption: p.message ?? null,
    publishedAt: p.created_time ? new Date(p.created_time) : null,
    permalink: p.permalink_url ?? null,
    reactions: p.reactions?.summary?.total_count ?? null,
    comments: p.comments?.summary?.total_count ?? null,
    shares: p.shares?.count ?? (p.reactions || p.comments ? 0 : null), // Meta omits `shares` when there are none
    mediaType: p.attachments?.data?.[0]?.media_type ?? null,
  };
}

/** Lifetime post insights → our columns (only metrics Meta actually returned). */
export function mapPostInsights(data: InsightSeries[], field: Record<string, "reach" | "impressions" | "clicks" | "videoViews">) {
  const out: Partial<Record<"reach" | "impressions" | "clicks" | "videoViews", number | null>> = {};
  for (const s of data) {
    const col = field[s.name];
    if (col) out[col] = num(s.values?.[0]?.value);
  }
  return out;
}

export const engagementOf = (p: { reactions?: number | null; comments?: number | null; shares?: number | null; clicks?: number | null }) =>
  p.reactions == null && p.comments == null && p.shares == null ? null : (p.reactions ?? 0) + (p.comments ?? 0) + (p.shares ?? 0);

/** Split a caption into text + hashtags as typed by the author. */
export function composeMessage(caption: string | null | undefined, hashtags: string[]) {
  const tags = hashtags.map((h) => h.trim().replace(/^#*/, "#")).filter((h) => h.length > 1);
  return [caption?.trim() ?? "", tags.join(" ")].filter(Boolean).join("\n\n");
}

// ───────────── Marketing API ─────────────

/** Currencies Meta reports budgets in without minor units (offset 1); everything else uses cents (offset 100). */
const ZERO_DECIMAL = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);
export const fromMinor = (v: string | number | null | undefined, currency: string) => {
  if (v == null || v === "" || Number(v) === 0) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n / (ZERO_DECIMAL.has(currency.toUpperCase()) ? 1 : 100) : null;
};

type Action = { action_type: string; value: string };
export type RawAdInsight = {
  date_start: string;
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  clicks?: string;
  inline_link_clicks?: string;
  actions?: Action[];
  action_values?: Action[];
};

const pick = (list: Action[] | undefined, types: string[]) => {
  for (const t of types) {
    const a = list?.find((x) => x.action_type === t);
    if (a) return Number(a.value);
  }
  return null;
};

// "lead" is Meta's de-duplicated total; the specific types are only used when it is absent (never added on top).
const LEAD_TYPES = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];
// "omni_purchase" already includes website + app + offline purchases, so the first one found wins.
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"];

export function mapAdInsight(r: RawAdInsight) {
  const n = (v?: string) => (v == null ? 0 : Number(v) || 0);
  return {
    date: r.date_start,
    spend: n(r.spend),
    impressions: Math.round(n(r.impressions)),
    reach: r.reach != null ? Math.round(n(r.reach)) : null,
    clicks: Math.round(n(r.clicks)),
    linkClicks: r.inline_link_clicks != null ? Math.round(n(r.inline_link_clicks)) : null,
    leads: pick(r.actions, LEAD_TYPES),
    conversions: pick(r.actions, PURCHASE_TYPES),
    conversionValue: pick(r.action_values, PURCHASE_TYPES),
    videoViews: pick(r.actions, ["video_view"]),
  };
}
