// Pure mappers from Google API responses to our rows (no I/O — unit tested in tests/units.test.ts).

/** GA4 "20261125" → UTC-midnight calendar date. */
export function ga4Date(v: string): Date {
  return new Date(Date.UTC(Number(v.slice(0, 4)), Number(v.slice(4, 6)) - 1, Number(v.slice(6, 8))));
}

export type Ga4Row = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] };
export const GA4_METRICS = ["totalUsers", "newUsers", "sessions", "engagedSessions", "userEngagementDuration", "keyEvents", "activeUsers"] as const;
/** Same list with the legacy "conversions" metric in keyEvents' place (older properties). */
export const GA4_METRICS_LEGACY = GA4_METRICS.map((m) => (m === "keyEvents" ? "conversions" : m));

/**
 * Map runReport rows (dimensions: [date, (breakdown)?]) to AnalyticsMetric rows.
 * Metrics are read BY NAME using the request's metric list, so order changes/fallbacks can't shift columns.
 * GA4 "average engagement time" = userEngagementDuration / activeUsers.
 */
export function mapGa4Rows(rows: Ga4Row[], dimension: string, topPerDay?: number, metricNames: readonly string[] = GA4_METRICS) {
  const idx = (name: string) => metricNames.indexOf(name);
  const out = rows.map((r) => {
    const d = r.dimensionValues ?? [];
    const m = (r.metricValues ?? []).map((x) => Number(x.value));
    const get = (name: string) => (idx(name) >= 0 ? (m[idx(name)] ?? 0) : 0);
    const users = Math.round(get("totalUsers"));
    const active = idx("activeUsers") >= 0 ? Math.round(get("activeUsers")) : null;
    const engagementSec = get("userEngagementDuration");
    return {
      date: ga4Date(d[0].value),
      dimension,
      dimensionValue: dimension === "total" ? "" : (d[1]?.value ?? "(not set)").slice(0, 500),
      users,
      activeUsers: active,
      newUsers: Math.round(get("newUsers")),
      sessions: Math.round(get("sessions")),
      engagedSessions: Math.round(get("engagedSessions")),
      engagementSec,
      avgEngagementSec: active ? engagementSec / active : null,
      conversions: idx("keyEvents") >= 0 ? get("keyEvents") : get("conversions"),
      source: "API" as const,
    };
  });
  if (!topPerDay) return out;
  // keep the top N breakdown values (by sessions) per day
  const byDay = new Map<number, typeof out>();
  for (const r of out) byDay.set(r.date.getTime(), [...(byDay.get(r.date.getTime()) ?? []), r]);
  return [...byDay.values()].flatMap((list) => list.sort((a, b) => b.sessions - a.sessions).slice(0, topPerDay));
}

export type GscRow = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number };

/** Map searchAnalytics rows (dimensions: [date, (breakdown)?]) to SearchPerformance rows. */
export function mapGscRows(rows: GscRow[], breakdown: "" | "query" | "page" | "country" | "device" | "appearance") {
  return rows.map((r) => {
    const [date, value = ""] = r.keys ?? [];
    return {
      date: new Date(`${date}T00:00:00.000Z`),
      query: breakdown === "query" ? value.slice(0, 1000) : "",
      page: breakdown === "page" ? value.slice(0, 2000) : "",
      country: breakdown === "country" ? value : "",
      device: breakdown === "device" ? value : "",
      appearance: breakdown === "appearance" ? value : "",
      clicks: Math.round(r.clicks),
      impressions: Math.round(r.impressions),
      ctr: r.ctr,
      position: r.position,
      source: "API" as const,
    };
  });
}

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

export type GbpReview = {
  reviewId?: string;
  name?: string;
  reviewer?: { displayName?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: { comment?: string; updateTime?: string };
};

/** Map a v4 review. Google appends "(Translated by Google)" text to some comments — we keep the original part. */
export function mapGbpReview(r: GbpReview) {
  const rating = STARS[r.starRating ?? ""] ?? 0;
  const comment = r.comment?.split("\n\n(Translated by Google)")[0]?.split("(Original)\n").pop() ?? null;
  return {
    externalId: r.reviewId ?? r.name?.split("/").pop() ?? null,
    reviewerName: r.reviewer?.isAnonymous ? "Anonymous" : (r.reviewer?.displayName ?? null),
    rating,
    content: comment,
    reviewedAt: new Date(r.createTime ?? Date.now()),
    updatedAtExt: r.updateTime ? new Date(r.updateTime) : null,
    replyText: r.reviewReply?.comment ?? null,
    repliedAt: r.reviewReply?.updateTime ? new Date(r.reviewReply.updateTime) : null,
    source: "API" as const,
  };
}

export type GbpLocation = {
  name?: string;
  title?: string;
  phoneNumbers?: { primaryPhone?: string };
  websiteUri?: string;
  categories?: { primaryCategory?: { displayName?: string }; additionalCategories?: { displayName?: string }[] };
  storefrontAddress?: { addressLines?: string[]; locality?: string; administrativeArea?: string; postalCode?: string; regionCode?: string };
  regularHours?: unknown;
  profile?: { description?: string };
  metadata?: { mapsUri?: string };
};

export function mapGbpLocation(l: GbpLocation) {
  const a = l.storefrontAddress;
  const address = a ? [...(a.addressLines ?? []), a.locality, a.administrativeArea, a.postalCode, a.regionCode].filter(Boolean).join(", ") : null;
  return {
    name: l.title ?? "Unnamed location",
    address,
    phone: l.phoneNumbers?.primaryPhone ?? null,
    website: l.websiteUri ?? null,
    category: l.categories?.primaryCategory?.displayName ?? null,
    additionalCategories: (l.categories?.additionalCategories ?? []).map((c) => c.displayName ?? "").filter(Boolean),
    hours: (l.regularHours ?? null) as object | null,
    description: l.profile?.description ?? null,
    mapsUrl: l.metadata?.mapsUri ?? null,
  };
}

/** Typical organic CTR by position (industry benchmark curve) — used only to *flag* opportunities, never shown as data. */
export function expectedCtr(position: number) {
  if (position < 1.5) return 0.28;
  if (position < 2.5) return 0.15;
  if (position < 3.5) return 0.1;
  if (position < 4.5) return 0.07;
  if (position < 5.5) return 0.05;
  if (position < 10.5) return 0.025;
  if (position < 20.5) return 0.01;
  return 0.003;
}
