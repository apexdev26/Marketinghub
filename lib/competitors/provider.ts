import "server-only";
import { dfsPost } from "@/lib/integrations/dataforseo";

/**
 * DataForSEO Labs / Backlinks / SERP (Ads Transparency) calls for competitor research, mapped to plain shapes.
 * Docs: docs.dataforseo.com/v3 — dataforseo_labs/google/{domain_rank_overview,ranked_keywords,relevant_pages}/live,
 * backlinks/{summary,backlinks,referring_domains,anchors}/live, serp/google/ads_search/live/advanced.
 * Traffic values (etv) are DataForSEO ESTIMATES and are labelled as such wherever they are shown.
 */
export const PROVIDER = "DataForSEO";

const loc = (location: string) => (location?.trim() ? { location_name: location.trim() } : { location_code: 2840 });
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown) => (n(v) == null ? null : Math.round(v as number));
const ts = (v: unknown) => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v.replace(/ ([+-]\d\d:\d\d)$/, "$1").replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
};

type Organic = { pos_1?: number; pos_2_3?: number; pos_4_10?: number; etv?: number; count?: number; estimated_paid_traffic_cost?: number };

export async function domainOverview(domain: string, location: string) {
  const r = await dfsPost<{ items?: { metrics?: { organic?: Organic } }[] }>("/dataforseo_labs/google/domain_rank_overview/live", [{ target: domain, ...loc(location), language_code: "en" }]);
  const o = r[0]?.items?.[0]?.metrics?.organic;
  if (!o) return null; // the provider has no data for this domain — stored as empty, never as 0
  const top3 = (o.pos_1 ?? 0) + (o.pos_2_3 ?? 0);
  return { organicKeywords: int(o.count), top3, top10: top3 + (o.pos_4_10 ?? 0), etv: n(o.etv), etvCost: n(o.estimated_paid_traffic_cost) };
}

type RankedItem = {
  keyword_data?: { keyword?: string; keyword_info?: { search_volume?: number | null; cpc?: number | null }; keyword_properties?: { keyword_difficulty?: number | null }; search_intent_info?: { main_intent?: string | null } };
  ranked_serp_element?: { serp_item?: { type?: string; rank_group?: number; url?: string; etv?: number } };
};

/** Organic keywords the domain ranks for, highest estimated traffic first. */
export async function rankedKeywords(domain: string, location: string, limit = 1000) {
  const r = await dfsPost<{ items?: RankedItem[] }>("/dataforseo_labs/google/ranked_keywords/live", [
    { target: domain, ...loc(location), language_code: "en", item_types: ["organic"], limit: Math.min(limit, 1000), order_by: ["ranked_serp_element.serp_item.etv,desc"] },
  ]);
  return (r[0]?.items ?? [])
    .filter((i) => i.keyword_data?.keyword && i.ranked_serp_element?.serp_item?.rank_group != null)
    .map((i) => ({
      keyword: i.keyword_data!.keyword!,
      position: i.ranked_serp_element!.serp_item!.rank_group!,
      url: i.ranked_serp_element?.serp_item?.url ?? null,
      searchVolume: int(i.keyword_data?.keyword_info?.search_volume),
      cpc: n(i.keyword_data?.keyword_info?.cpc),
      difficulty: int(i.keyword_data?.keyword_properties?.keyword_difficulty),
      etv: n(i.ranked_serp_element?.serp_item?.etv),
      intent: i.keyword_data?.search_intent_info?.main_intent ?? null,
    }));
}

/** Pages bringing the most (estimated) organic traffic. */
export async function topPages(domain: string, location: string, limit = 100) {
  const r = await dfsPost<{ items?: { page_address?: string; metrics?: { organic?: Organic } }[] }>("/dataforseo_labs/google/relevant_pages/live", [
    { target: domain, ...loc(location), language_code: "en", item_types: ["organic"], limit: Math.min(limit, 1000), order_by: ["metrics.organic.etv,desc"] },
  ]);
  return (r[0]?.items ?? [])
    .filter((i) => i.page_address)
    .map((i) => {
      const o = i.metrics?.organic ?? {};
      const top3 = (o.pos_1 ?? 0) + (o.pos_2_3 ?? 0);
      return { url: i.page_address!, etv: n(o.etv), keywords: int(o.count), top3, top10: top3 + (o.pos_4_10 ?? 0) };
    });
}

// ───────────── Backlinks API ─────────────

const blTarget = (target: string) => ({ target, include_subdomains: true, exclude_internal_backlinks: true });

export async function backlinkSummary(target: string, _type: "domain" | "url") {
  const r = await dfsPost<Record<string, unknown>>("/backlinks/summary/live", [{ ...blTarget(target), backlinks_status_type: "live", rank_scale: "one_thousand" }]);
  const s = r[0];
  if (!s) return null;
  return {
    backlinks: int(s.backlinks),
    referringDomains: int(s.referring_domains),
    referringDomainsNofollow: int(s.referring_domains_nofollow),
    referringMainDomains: int(s.referring_main_domains),
    referringIps: int(s.referring_ips),
    referringPages: int(s.referring_pages),
    nofollowBacklinks: int(s.referring_pages_nofollow), // pages linking only with nofollow
    brokenBacklinks: int(s.broken_backlinks),
    rank: int(s.rank),
    spamScore: int(s.backlinks_spam_score),
    firstSeen: ts(s.first_seen)?.toISOString() ?? null,
    linkTypes: (s.referring_links_types as Record<string, number> | undefined) ?? null,
    linkAttributes: (s.referring_links_attributes as Record<string, number> | undefined) ?? null,
    tlds: (s.referring_links_tld as Record<string, number> | undefined) ?? null,
    countries: (s.referring_links_countries as Record<string, number> | undefined) ?? null,
  };
}

type RawBacklink = { domain_from?: string; url_from?: string; url_to?: string; anchor?: string | null; dofollow?: boolean; attributes?: string[] | null; item_type?: string; domain_from_rank?: number; first_seen?: string; last_seen?: string; is_new?: boolean; is_lost?: boolean };

/** Backlinks (live and recently lost), strongest referring domains first. `total` is what the provider has. */
export async function backlinkList(target: string, limit = 1000) {
  const r = await dfsPost<{ total_count?: number; items?: RawBacklink[] }>("/backlinks/backlinks/live", [{ ...blTarget(target), mode: "as_is", backlinks_status_type: "all", limit: Math.min(limit, 1000), order_by: ["domain_from_rank,desc"] }]);
  const items = r[0]?.items ?? [];
  return {
    total: int(r[0]?.total_count),
    links: items
      .filter((i) => i.url_from)
      .map((i) => ({
        urlFrom: i.url_from!,
        domainFrom: (i.domain_from ?? "").replace(/^www\./, ""),
        urlTo: i.url_to ?? "",
        anchor: i.anchor ?? null,
        dofollow: typeof i.dofollow === "boolean" ? i.dofollow : null,
        rel: i.attributes ?? [],
        itemType: i.item_type ?? null,
        domainFromRank: int(i.domain_from_rank),
        firstSeen: ts(i.first_seen),
        lastSeen: ts(i.last_seen),
        isNew: !!i.is_new,
        isLost: !!i.is_lost,
      })),
  };
}

export async function referringDomains(target: string, limit = 1000) {
  const r = await dfsPost<{ total_count?: number; items?: { domain?: string; backlinks?: number; referring_pages_nofollow?: number; referring_pages?: number; rank?: number; first_seen?: string; lost_date?: string | null }[] }>("/backlinks/referring_domains/live", [
    { ...blTarget(target), backlinks_status_type: "all", limit: Math.min(limit, 1000), order_by: ["rank,desc"] },
  ]);
  return {
    total: int(r[0]?.total_count),
    domains: (r[0]?.items ?? [])
      .filter((i) => i.domain)
      .map((i) => ({
        domain: i.domain!.replace(/^www\./, ""),
        backlinks: int(i.backlinks),
        // dofollow pages ≈ referring pages minus nofollow-only pages (as reported by the provider)
        dofollow: i.referring_pages != null && i.referring_pages_nofollow != null ? Math.max(0, i.referring_pages - i.referring_pages_nofollow) : null,
        rank: int(i.rank),
        firstSeen: ts(i.first_seen),
        lostDate: ts(i.lost_date),
      })),
  };
}

export async function anchors(target: string, limit = 100) {
  const r = await dfsPost<{ items?: { anchor?: string; backlinks?: number; referring_domains?: number; referring_domains_nofollow?: number }[] }>("/backlinks/anchors/live", [{ ...blTarget(target), backlinks_status_type: "live", limit: Math.min(limit, 1000), order_by: ["backlinks,desc"] }]);
  return (r[0]?.items ?? []).map((i) => ({ anchor: i.anchor ?? "", backlinks: int(i.backlinks), referringDomains: int(i.referring_domains), nofollowDomains: int(i.referring_domains_nofollow) }));
}

// ───────────── Google Ads Transparency Center (via DataForSEO SERP API) ─────────────

type RawTransparencyAd = { type?: string; advertiser_id?: string; creative_id?: string; title?: string; url?: string; verified?: boolean; format?: string; preview_image?: { url?: string } | { url?: string }[] | null; preview_url?: string | null; first_shown?: string; last_shown?: string };

/** Public ads shown in the Transparency Center for an advertiser id or a domain (no spend — Google doesn't publish it). */
export async function transparencyAds(q: { advertiserId?: string | null; domain?: string | null }, location?: string) {
  const body: Record<string, unknown> = { platform: "all", format: "all", depth: 120 };
  if (q.advertiserId) body.advertiser_ids = [q.advertiserId];
  else body.target = q.domain;
  if (location?.trim()) body.location_name = location.trim();
  const r = await dfsPost<{ items?: RawTransparencyAd[] }>("/serp/google/ads_search/live/advanced", [body]);
  return (r[0]?.items ?? [])
    .filter((i) => i.creative_id)
    .map((i) => {
      const img = Array.isArray(i.preview_image) ? i.preview_image[0] : i.preview_image;
      const last = ts(i.last_shown);
      return {
        externalId: i.creative_id!,
        advertiserId: i.advertiser_id ?? null,
        advertiserName: i.title ?? null,
        verified: !!i.verified,
        format: i.format ?? null,
        libraryUrl: i.url ?? null,
        previewUrl: img?.url ?? null,
        startedAt: ts(i.first_shown),
        lastShown: last,
        // Shown within the last ~2 days counts as running; Google doesn't publish an explicit status.
        isActive: last ? Date.now() - last.getTime() < 2 * 864e5 : null,
      };
    });
}
