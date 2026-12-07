import "server-only";
import { googleFetch } from "./oauth";
import { G } from "./endpoints";
import { GA4_METRICS, GA4_METRICS_LEGACY, type Ga4Row, type GbpLocation, type GbpReview, type GscRow } from "./mappers";

// ───────────── Discovery (what this Google login can access) ─────────────

export async function listGa4Properties(integrationId: string) {
  const out: { propertyId: string; displayName: string; accountName: string }[] = [];
  let pageToken: string | undefined;
  do {
    const r = await googleFetch<{ accountSummaries?: { displayName?: string; propertySummaries?: { property: string; displayName?: string }[] }[]; nextPageToken?: string }>(
      integrationId,
      `${G.analyticsAdmin}/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
    );
    for (const a of r.accountSummaries ?? []) for (const p of a.propertySummaries ?? []) out.push({ propertyId: p.property.replace("properties/", ""), displayName: p.displayName ?? p.property, accountName: a.displayName ?? "" });
    pageToken = r.nextPageToken;
  } while (pageToken && out.length < 2000);
  return out;
}

export async function listGscSites(integrationId: string) {
  const r = await googleFetch<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>(integrationId, `${G.webmasters}/sites`);
  return (r.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => ({ siteUrl: s.siteUrl, permissionLevel: s.permissionLevel }));
}

export async function listGbpLocations(integrationId: string) {
  const out: { externalId: string; title: string; address: string | null; accountName: string }[] = [];
  const accounts = await googleFetch<{ accounts?: { name: string; accountName?: string }[] }>(integrationId, `${G.gbpAccounts}/accounts?pageSize=20`);
  for (const acc of accounts.accounts ?? []) {
    let pageToken: string | undefined;
    do {
      const r = await googleFetch<{ locations?: GbpLocation[]; nextPageToken?: string }>(
        integrationId,
        `${G.gbpInfo}/${acc.name}/locations?readMask=name,title,storefrontAddress&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      );
      for (const l of r.locations ?? []) {
        const a = l.storefrontAddress;
        out.push({
          externalId: `${acc.name}/${l.name}`, // accounts/{a}/locations/{l} — the v4 reviews API needs both ids
          title: l.title ?? l.name ?? "",
          address: a ? [...(a.addressLines ?? []), a.locality].filter(Boolean).join(", ") : null,
          accountName: acc.accountName ?? acc.name,
        });
      }
      pageToken = r.nextPageToken;
    } while (pageToken && out.length < 2000);
  }
  return out;
}

// ───────────── Data ─────────────

export async function ga4RunReport(integrationId: string, propertyId: string, body: { startDate: string; endDate: string; dimensions: string[]; limit?: number; orderBySessions?: boolean }) {
  const req = (metrics: readonly string[]) => ({
    dateRanges: [{ startDate: body.startDate, endDate: body.endDate }],
    dimensions: body.dimensions.map((name) => ({ name })),
    metrics: metrics.map((name) => ({ name })),
    limit: body.limit ?? 100000,
    ...(body.orderBySessions ? { orderBys: [{ metric: { metricName: "sessions" }, desc: true }] } : {}),
  });
  const url = `${G.analyticsData}/properties/${encodeURIComponent(propertyId)}:runReport`;
  try {
    const r = await googleFetch<{ rows?: Ga4Row[]; rowCount?: number }>(integrationId, url, { body: req(GA4_METRICS) });
    return { ...r, metricNames: GA4_METRICS as readonly string[] };
  } catch (e) {
    // Older properties may not expose "keyEvents" yet — fall back to the legacy "conversions" metric (same position).
    if (/keyEvents/i.test((e as Error).message)) {
      const r = await googleFetch<{ rows?: Ga4Row[]; rowCount?: number }>(integrationId, url, { body: req(GA4_METRICS_LEGACY) });
      return { ...r, metricNames: GA4_METRICS_LEGACY as readonly string[] };
    }
    throw e;
  }
}

/** GA4 property metadata — we need its reporting time zone. */
export async function ga4Property(integrationId: string, propertyId: string) {
  return googleFetch<{ timeZone?: string; displayName?: string }>(integrationId, `${G.analyticsAdmin}/properties/${encodeURIComponent(propertyId)}`);
}

export async function gscQuery(integrationId: string, siteUrl: string, body: { startDate: string; endDate: string; dimensions: string[]; rowLimit?: number; startRow?: number }) {
  return googleFetch<{ rows?: GscRow[] }>(integrationId, `${G.webmasters}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    body: { startDate: body.startDate, endDate: body.endDate, dimensions: body.dimensions, rowLimit: body.rowLimit ?? 25000, startRow: body.startRow ?? 0, type: "web" },
  });
}

export async function gscSitemaps(integrationId: string, siteUrl: string) {
  return googleFetch<{ sitemap?: unknown[] }>(integrationId, `${G.webmasters}/sites/${encodeURIComponent(siteUrl)}/sitemaps`);
}

export async function gscInspect(integrationId: string, siteUrl: string, inspectionUrl: string) {
  return googleFetch<{ inspectionResult?: Record<string, unknown> }>(integrationId, `${G.searchConsole}/urlInspection/index:inspect`, { body: { inspectionUrl, siteUrl, languageCode: "en-US" } });
}

export async function gbpLocation(integrationId: string, externalId: string) {
  const loc = externalId.slice(externalId.indexOf("locations/"));
  return googleFetch<GbpLocation>(integrationId, `${G.gbpInfo}/${loc}?readMask=name,title,storefrontAddress,phoneNumbers,websiteUri,categories,regularHours,profile,metadata`);
}

export async function gbpReviews(integrationId: string, externalId: string, pageToken?: string) {
  return googleFetch<{ reviews?: GbpReview[]; averageRating?: number; totalReviewCount?: number; nextPageToken?: string }>(
    integrationId,
    `${G.gbpV4}/${externalId}/reviews?pageSize=50&orderBy=updateTime%20desc${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
  );
}

export async function gbpReply(integrationId: string, externalId: string, reviewId: string, comment: string) {
  return googleFetch<{ comment?: string; updateTime?: string }>(integrationId, `${G.gbpV4}/${externalId}/reviews/${encodeURIComponent(reviewId)}/reply`, { method: "PUT", body: { comment } });
}

export async function gbpUpdateDescription(integrationId: string, externalId: string, description: string) {
  const loc = externalId.slice(externalId.indexOf("locations/"));
  return googleFetch<GbpLocation>(integrationId, `${G.gbpInfo}/${loc}?updateMask=profile.description`, { method: "PATCH", body: { profile: { description } } });
}
