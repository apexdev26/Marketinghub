// TEST-ONLY mock of the Google APIs MarketingHub uses (OAuth, GA4 Admin/Data, Search Console, Business Profile).
// Deterministic data. Started by tests via `.claude/launch.json` ("google-mock", port 3199). Never use in production.
import { createServer } from "node:http";
import { createHash } from "node:crypto";

const PORT = Number(process.env.MOCK_GOOGLE_PORT ?? 3199);
const codes = new Map(); // code → { challenge, scope }
const replies = new Map(); // reviewId → { comment, updateTime }
let description = "Family dental clinic in South London.";
let tokenSeq = 0;
const sheets = new Map(); // spreadsheetId → { title, sheets, values }
const revoked = new Set();

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
const seed = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };
function* days(start, end) { for (let d = new Date(start + "T00:00:00Z"); d <= new Date(end + "T00:00:00Z"); d = new Date(d.getTime() + 864e5)) yield d.toISOString().slice(0, 10); }

const CHANNELS = ["Organic Search", "Direct", "Referral", "Organic Social", "Paid Search"];
const PAGES = ["/", "/services", "/blog/teeth-whitening-guide", "/contact", "/about", "/locations/croydon"];
const COUNTRIES = ["United Kingdom", "United States", "Ireland", "India"];
const DEVICES = ["mobile", "desktop", "tablet"];
const QUERIES = ["dentist near me", "emergency dentist", "teeth whitening cost", "invisalign london", "dental implants price", "nhs dentist croydon", "best dentist south london", "root canal pain"];

function ga4Row(date, dimValue) {
  const r = seed(date + (dimValue ?? ""));
  const scale = dimValue ? 0.3 : 1;
  const sessions = Math.round((120 + r * 80) * scale);
  const users = Math.round(sessions * 0.82);
  const active = Math.round(users * 0.9); // activeUsers < totalUsers, as in GA4
  return { totalUsers: users, activeUsers: active, newUsers: Math.round(users * 0.6), sessions, engagedSessions: Math.round(sessions * 0.58), userEngagementDuration: active * 80, keyEvents: Math.round(sessions * 0.03), conversions: Math.round(sessions * 0.03) };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;

  // ── test helper: start every suite from the same state ──
  if (p === "/__reset") {
    replies.clear();
    revoked.clear();
    codes.clear();
    description = "Family dental clinic in South London.";
    return json(res, 200, { ok: true });
  }

  // ── Sheets API v4 (spreadsheets.create + values.batchUpdate) ──
  if (p === "/__sheets") return json(res, 200, [...sheets.entries()].map(([id, s]) => ({ id, ...s })));
  if (p.startsWith("/sheets/v4/spreadsheets")) {
    if (!/^Bearer mock-at-\d+$/.test(req.headers.authorization ?? "")) return json(res, 401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (p === "/sheets/v4/spreadsheets" && req.method === "POST") {
      const id = "sheet-" + Math.random().toString(36).slice(2, 10);
      sheets.set(id, { title: body.properties?.title ?? null, sheets: (body.sheets ?? []).map((s) => s.properties?.title), values: {} });
      return json(res, 200, { spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`, properties: body.properties, sheets: body.sheets });
    }
    const m = p.match(/^\/sheets\/v4\/spreadsheets\/([^/]+)\/values:batchUpdate$/);
    if (m && req.method === "POST") {
      const s = sheets.get(decodeURIComponent(m[1]));
      if (!s) return json(res, 404, { error: { code: 404, message: "Requested entity was not found.", status: "NOT_FOUND" } });
      s.valueInputOption = body.valueInputOption;
      for (const d of body.data ?? []) s.values[d.range] = d.values;
      return json(res, 200, { spreadsheetId: m[1], totalUpdatedRows: (body.data ?? []).reduce((a, d) => a + (d.values?.length ?? 0), 0) });
    }
    return json(res, 404, { error: { code: 404, message: "Not found", status: "NOT_FOUND" } });
  }

  // ── OAuth ──
  if (p === "/o/oauth2/v2/auth") {
    const code = "code-" + Math.random().toString(36).slice(2);
    codes.set(code, { challenge: url.searchParams.get("code_challenge"), scope: url.searchParams.get("scope") });
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state"));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (p === "/token" && req.method === "POST") {
    const f = new URLSearchParams(await readBody(req));
    if (f.get("client_id") !== "mock-client" || f.get("client_secret") !== "mock-secret") return json(res, 401, { error: "invalid_client" });
    if (f.get("grant_type") === "authorization_code") {
      const c = codes.get(f.get("code"));
      codes.delete(f.get("code"));
      if (!c) return json(res, 400, { error: "invalid_grant", error_description: "Bad code" });
      const ch = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
      if (ch !== c.challenge) return json(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
      revoked.delete("mock-rt"); // a fresh consent creates a new grant
      return json(res, 200, { access_token: `mock-at-${++tokenSeq}`, expires_in: 3600, refresh_token: "mock-rt", scope: c.scope, token_type: "Bearer" });
    }
    if (f.get("grant_type") === "refresh_token") {
      if (f.get("refresh_token") !== "mock-rt" || revoked.has("mock-rt")) return json(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      return json(res, 200, { access_token: `mock-at-${++tokenSeq}`, expires_in: 3600, token_type: "Bearer" });
    }
    return json(res, 400, { error: "unsupported_grant_type" });
  }
  if (p === "/revoke") {
    // Like Google: revoking a token revokes the whole grant (refresh token stops working).
    const f = new URLSearchParams(await readBody(req));
    if (f.get("token")) revoked.add(f.get("token"));
    return json(res, 200, {});
  }

  // ── everything below needs a bearer token ──
  if (!/^Bearer mock-at-\d+$/.test(req.headers.authorization ?? "")) return json(res, 401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
  if (p === "/userinfo") return json(res, 200, { email: "marketing@client.example", email_verified: true });

  // ── GA4 ──
  if (p === "/analyticsadmin/v1beta/accountSummaries")
    return json(res, 200, { accountSummaries: [{ name: "accountSummaries/1", account: "accounts/1", displayName: "Mock Agency", propertySummaries: [{ property: "properties/111", displayName: "Mock Dental — GA4" }, { property: "properties/222", displayName: "Mock Blog — GA4" }] }] });
  const prop = p.match(/^\/analyticsadmin\/v1beta\/properties\/(\d+)$/);
  if (prop) return json(res, 200, { name: `properties/${prop[1]}`, displayName: "Mock", timeZone: "Europe/London", currencyCode: "GBP" });
  const run = p.match(/^\/analyticsdata\/v1beta\/properties\/(\d+):runReport$/);
  if (run && req.method === "POST") {
    const b = JSON.parse(await readBody(req));
    const { startDate, endDate } = b.dateRanges[0];
    const dims = b.dimensions.map((d) => d.name);
    if (b.metrics.some((m) => m.name === "keyEvents") && run[1] === "222") return json(res, 400, { error: { code: 400, message: "Field keyEvents is not a valid metric.", status: "INVALID_ARGUMENT" } });
    const names = b.metrics.map((m) => m.name);
    const rows = [];
    if (dims.length === 0) {
      // Period totals: users are de-duplicated (lower than the sum of daily users)
      const sum = {};
      for (const d of days(startDate, endDate)) { const m = ga4Row(d); for (const k of Object.keys(m)) sum[k] = (sum[k] ?? 0) + m[k]; }
      for (const k of ["totalUsers", "activeUsers", "newUsers"]) sum[k] = Math.round(sum[k] * 0.7);
      rows.push({ metricValues: names.map((n) => ({ value: String(sum[n] ?? 0) })) });
      return json(res, 200, { rows, rowCount: 1 });
    }
    const values = { sessionDefaultChannelGroup: CHANNELS, landingPage: PAGES, country: COUNTRIES, deviceCategory: DEVICES }[dims[1]] ?? [null];
    for (const d of days(startDate, endDate)) for (const v of values) {
      const m = ga4Row(d, v);
      rows.push({ dimensionValues: [{ value: d.replaceAll("-", "") }, ...(v ? [{ value: v }] : [])], metricValues: names.map((n) => ({ value: String(m[n] ?? 0) })) });
    }
    return json(res, 200, { rows, rowCount: rows.length });
  }

  // ── Search Console ──
  if (p === "/webmasters/v3/sites") return json(res, 200, { siteEntry: [{ siteUrl: "sc-domain:mockdental.example", permissionLevel: "siteOwner" }, { siteUrl: "https://blog.mockdental.example/", permissionLevel: "siteFullUser" }, { siteUrl: "https://unverified.example/", permissionLevel: "siteUnverifiedUser" }] });
  const sa = p.match(/^\/webmasters\/v3\/sites\/(.+)\/searchAnalytics\/query$/);
  if (sa && req.method === "POST") {
    const b = JSON.parse(await readBody(req));
    if ((b.startRow ?? 0) > 0) return json(res, 200, { rows: [] });
    const dim = b.dimensions[1];
    const values = { query: QUERIES, page: PAGES.map((x) => "https://mockdental.example" + x), country: ["gbr", "usa", "irl"], device: ["MOBILE", "DESKTOP", "TABLET"], searchAppearance: ["REVIEW_SNIPPET", "FAQ"] }[dim] ?? [null];
    // "recent" = the last 4 weeks before today (independent of how the request window is split)
    const end = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime() - 864e5;
    const rows = [];
    for (const d of days(b.startDate, b.endDate)) {
      const recent = end - new Date(d + "T00:00:00Z").getTime() < 28 * 864e5; // the last 4 weeks differ from the 4 before
      for (const [i, v] of values.entries()) {
        const r = seed(d + (v ?? ""));
        const impressions = Math.round((v ? 400 / (i + 1) : 2600) * (0.8 + r * 0.4));
        // query 0 improves recently, query 1 drops, page 2 loses clicks; query 6 sits in "striking distance"
        let position = v ? 3 + i * 2.2 + r : 7.5;
        if (v === QUERIES[0]) position = recent ? 2.1 : 6.4;
        if (v === QUERIES[1]) position = recent ? 9.8 : 3.2;
        if (v === QUERIES[6]) position = 14 + r;
        let ctr = Math.max(0.002, 0.3 / position);
        if (v === "https://mockdental.example/blog/teeth-whitening-guide") { ctr = recent ? 0.004 : 0.06; position = 3.5; }
        const clicks = Math.round(impressions * ctr);
        rows.push({ keys: [d, ...(v ? [v] : [])], clicks, impressions, ctr: impressions ? clicks / impressions : 0, position });
      }
    }
    return json(res, 200, { rows, responseAggregationType: "byPage" });
  }
  if (/^\/webmasters\/v3\/sites\/.+\/sitemaps$/.test(p)) return json(res, 200, { sitemap: [{ path: "https://mockdental.example/sitemap.xml", lastSubmitted: "2026-11-01T10:00:00Z", lastDownloaded: "2026-11-24T03:00:00Z", isPending: false, isSitemapsIndex: false, warnings: "0", errors: "0", contents: [{ type: "web", submitted: "42", indexed: "39" }] }] });
  if (p === "/searchconsole/v1/urlInspection/index:inspect" && req.method === "POST") {
    const b = JSON.parse(await readBody(req));
    return json(res, 200, { inspectionResult: { inspectionResultLink: "https://search.google.com/search-console/inspect", indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED", lastCrawlTime: "2026-11-20T08:00:00Z", pageFetchState: "SUCCESSFUL", googleCanonical: b.inspectionUrl, userCanonical: b.inspectionUrl }, mobileUsabilityResult: { verdict: "PASS" } } });
  }

  // ── Business Profile ──
  if (p === "/mybusinessaccountmanagement/v1/accounts") return json(res, 200, { accounts: [{ name: "accounts/900", accountName: "Mock Dental Group", type: "LOCATION_GROUP" }] });
  if (p === "/mybusinessbusinessinformation/v1/accounts/900/locations") return json(res, 200, { locations: [{ name: "locations/77", title: "Mock Dental Croydon", storefrontAddress: { addressLines: ["1 High St"], locality: "Croydon" } }] });
  const loc = p.match(/^\/mybusinessbusinessinformation\/v1\/locations\/(\d+)$/);
  if (loc) {
    if (req.method === "PATCH") description = JSON.parse(await readBody(req)).profile.description;
    return json(res, 200, { name: `locations/${loc[1]}`, title: "Mock Dental Croydon", phoneNumbers: { primaryPhone: "020 0000 0000" }, websiteUri: "https://mockdental.example/", categories: { primaryCategory: { displayName: "Dentist" }, additionalCategories: [{ displayName: "Cosmetic dentist" }] }, storefrontAddress: { addressLines: ["1 High St"], locality: "Croydon", postalCode: "CR0 1AA", regionCode: "GB" }, profile: { description }, metadata: { mapsUri: "https://maps.google.com/?cid=77" } });
  }
  const rv = p.match(/^\/mybusiness\/v4\/accounts\/900\/locations\/77\/reviews$/);
  if (rv) {
    const reviews = [5, 4, 1, 5, 2, 3, 5].map((s, i) => ({
      reviewId: `rev-${i + 1}`,
      reviewer: { displayName: `Patient ${i + 1}` },
      starRating: ["ONE", "TWO", "THREE", "FOUR", "FIVE"][s - 1],
      comment: i === 3 ? "Great staff!\n\n(Translated by Google)\nGroßartiges Personal!" : `Mock review ${i + 1}`,
      createTime: new Date(Date.UTC(2026, 10 - (i % 4), 5 + i)).toISOString(),
      updateTime: new Date(Date.UTC(2026, 10 - (i % 4), 5 + i)).toISOString(),
      ...(i === 0 ? { reviewReply: { comment: "Thank you!", updateTime: "2026-11-06T10:00:00Z" } } : replies.has(`rev-${i + 1}`) ? { reviewReply: replies.get(`rev-${i + 1}`) } : {}),
    }));
    return json(res, 200, { reviews, averageRating: 3.6, totalReviewCount: 7 });
  }
  const reply = p.match(/^\/mybusiness\/v4\/accounts\/900\/locations\/77\/reviews\/([^/]+)\/reply$/);
  if (reply && req.method === "PUT") {
    const b = JSON.parse(await readBody(req));
    const r = { comment: b.comment, updateTime: new Date().toISOString() };
    replies.set(decodeURIComponent(reply[1]), r);
    return json(res, 200, r);
  }
  // ── Google Ads API (GAQL) ──
  if (p.startsWith("/googleads/")) {
    if (req.headers["developer-token"] !== "mock-dev-token") return json(res, 401, { error: { code: 401, message: "Request is missing required authentication credential.", status: "UNAUTHENTICATED", details: [{ errors: [{ message: "The developer token is not valid." }] }] } });
    if (/\/customers:listAccessibleCustomers$/.test(p)) return json(res, 200, { resourceNames: ["customers/1112223333", "customers/4445556666"] });
    const sm = p.match(/\/customers\/(\d+)\/googleAds:search$/);
    if (sm && req.method === "POST") {
      const cid = sm[1];
      const login = req.headers["login-customer-id"];
      if (cid === "7778889999" && login !== "1112223333") return json(res, 403, { error: { code: 403, message: "The caller does not have permission", status: "PERMISSION_DENIED", details: [{ errors: [{ message: "User doesn't have permission to access customer. Note: If you're accessing a client customer, the manager's customer id must be set in the 'login-customer-id' header." }] }] } });
      const b = JSON.parse(await readBody(req));
      const q = b.query;
      const from = q.match(/FROM\s+(\w+)/i)?.[1];
      const range = q.match(/BETWEEN '(\d{4}-\d{2}-\d{2})' AND '(\d{4}-\d{2}-\d{2})'/);
      const camp = { id: "g1", name: "Search — Dentist", status: "ENABLED", advertisingChannelType: "SEARCH", biddingStrategyType: "MAXIMIZE_CONVERSIONS" };
      const M = (cost, imp, clicks, conv, val) => ({ costMicros: String(cost), impressions: String(imp), clicks: String(clicks), conversions: conv, conversionsValue: val });
      let results = [];
      if (from === "customer") {
        results = [cid === "1112223333" ? { customer: { id: cid, descriptiveName: "Mock Agency MCC", currencyCode: "GBP", timeZone: "Europe/London", manager: true, status: "ENABLED" } } : { customer: { id: cid, descriptiveName: cid === "4445556666" ? "Mock Direct Ads" : "Mock Dental Google Ads", currencyCode: cid === "4445556666" ? "USD" : "GBP", timeZone: cid === "4445556666" ? "America/New_York" : "Europe/London", manager: false, status: "ENABLED" } }];
      } else if (from === "customer_client") {
        results = [{ customerClient: { id: "7778889999", descriptiveName: "Mock Dental Google Ads", currencyCode: "GBP", timeZone: "Europe/London", manager: false, status: "ENABLED", level: "1" } }, { customerClient: { id: "1231231234", descriptiveName: "Cancelled client", currencyCode: "GBP", status: "CANCELED", manager: false } }];
      } else if (!range) {
        if (from === "campaign") results = [{ campaign: camp, campaignBudget: { amountMicros: "40000000" } }];
        if (from === "ad_group") results = [{ campaign: { id: "g1" }, adGroup: { id: "ag1", name: "Emergency dentist", status: "ENABLED" } }];
        if (from === "ad_group_ad") results = [{ campaign: { id: "g1" }, adGroup: { id: "ag1" }, adGroupAd: { status: "ENABLED", ad: { id: "ad1", type: "RESPONSIVE_SEARCH_AD", responsiveSearchAd: { headlines: [{ text: "Emergency Dentist Croydon" }, { text: "Open Today" }] } } } }];
        if (from === "ad_group_criterion") results = [
          { campaign: { id: "g1" }, adGroup: { id: "ag1" }, adGroupCriterion: { criterionId: "kw1", status: "ENABLED", keyword: { text: "emergency dentist", matchType: "PHRASE" }, qualityInfo: { qualityScore: 7 } } },
          { campaign: { id: "g1" }, adGroup: { id: "ag1" }, adGroupCriterion: { criterionId: "kw2", status: "ENABLED", keyword: { text: "dentist open now", matchType: "BROAD" } } }, // no Quality Score reported
        ];
      } else {
        for (const d of days(range[1], range[2])) {
          const seg = { date: d };
          if (from === "campaign") results.push({ campaign: camp, segments: seg, metrics: M(12345678, 1000, 50, 2.5, 100.25) });
          if (from === "ad_group") results.push({ campaign: camp, adGroup: { id: "ag1" }, segments: seg, metrics: M(12345678, 1000, 50, 2.5, 100.25) });
          if (from === "ad_group_ad") results.push({ campaign: camp, adGroupAd: { ad: { id: "ad1" } }, segments: seg, metrics: M(12345678, 1000, 50, 2.5, 100.25) });
          if (from === "keyword_view") results.push({ campaign: camp, adGroup: { id: "ag1" }, adGroupCriterion: { criterionId: "kw1" }, segments: seg, metrics: M(8000000, 600, 30, 1.5, 60) }, { campaign: camp, adGroup: { id: "ag1" }, adGroupCriterion: { criterionId: "kw2" }, segments: seg, metrics: M(4345678, 400, 20, 1, 40.25) });
          if (from === "search_term_view") results.push(
            { campaign: camp, adGroup: { id: "ag1" }, searchTermView: { searchTerm: "emergency dentist croydon", status: "ADDED" }, segments: { ...seg, searchTermMatchType: "PHRASE" }, metrics: M(5000000, 300, 20, 1, 40) },
            { campaign: camp, adGroup: { id: "ag1" }, searchTermView: { searchTerm: "dentist near me", status: "NONE" }, segments: { ...seg, searchTermMatchType: "BROAD" }, metrics: M(2000000, 200, 5, 0, 0) },
          );
        }
      }
      // page size 25 so multi-page responses are exercised
      const offset = Number(b.pageToken ?? 0);
      const page = results.slice(offset, offset + 25);
      return json(res, 200, { results: page, ...(offset + 25 < results.length ? { nextPageToken: String(offset + 25) } : {}) });
    }
  }
  json(res, 404, { error: { code: 404, message: `Mock has no route for ${req.method} ${p}` } });
});

server.listen(PORT, () => console.log(`Mock Google APIs listening on http://localhost:${PORT}`));
