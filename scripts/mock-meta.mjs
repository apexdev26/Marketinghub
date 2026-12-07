// TEST-ONLY mock of the Meta Graph API / Marketing API that MarketingHub uses (Facebook Login, Pages, insights,
// publishing, ad accounts). Deterministic data. Started via `.claude/launch.json` ("meta-mock", port 3198).
// Never use in production.
import { createServer } from "node:http";
import { createHmac } from "node:crypto";

const PORT = Number(process.env.MOCK_META_PORT ?? 3198);
const APP_ID = "mock-meta-app";
const SECRET = "mock-meta-secret";
const codes = new Set();
const revoked = new Set();
let seq = 0;
const published = []; // posts created through the API: { id, page, message, kind, photos, link, created_time }
const deleted = new Set();
const videos = new Map(); // video id → feed post id
const deletedPhotos = new Set();

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const err = (res, status, code, message) => json(res, status, { error: { message, type: "OAuthException", code, fbtrace_id: "mock" } });
const readBody = (req) => new Promise((r) => { const chunks = []; req.on("data", (c) => chunks.push(c)); req.on("end", () => r(Buffer.concat(chunks))); });
const seed = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };
function* days(start, endExclusive) { for (let d = new Date(start + "T00:00:00Z"); d < new Date(endExclusive + "T00:00:00Z"); d = new Date(d.getTime() + 864e5)) yield d.toISOString().slice(0, 10); }
const nextDay = (d) => new Date(new Date(d + "T00:00:00Z").getTime() + 864e5).toISOString().slice(0, 10);

const PAGES = {
  501: { id: "501", name: "Mock Dental Facebook", category: "Dentist", link: "https://facebook.com/mockdental", tasks: ["ANALYZE", "ADVERTISE", "MODERATE", "CREATE_CONTENT", "MANAGE"], followers_count: 1520, fan_count: 1490, picture: { data: { url: "https://example.com/p.png" } }, instagram_business_account: { id: "17841400000000001", username: "mockdental" } },
  502: { id: "502", name: "Mock Blog Page", category: "Blog", link: "https://facebook.com/mockblog", tasks: ["ANALYZE"], followers_count: 210, fan_count: 200, picture: { data: { url: "https://example.com/b.png" } } },
};
// Page insight metrics. Retired names reject like the real API (code 100) so the client must fall back.
const RETIRED = new Set(["page_media_view", "page_total_media_view_unique", "page_views_total", "post_total_media_view_unique", "post_media_view"]);
function pageMetric(name, day) {
  const r = seed(name + day);
  const t = new Date(day + "T00:00:00Z").getTime() / 864e5;
  switch (name) {
    case "page_impressions": return Math.round(900 + r * 300);
    case "page_impressions_unique": return Math.round(600 + r * 200);
    case "page_post_engagements": return Math.round(40 + r * 30);
    case "page_follows": return Math.round(1000 + (t % 1000) * 0.5); // lifetime total, grows by 0.5/day
    case "page_daily_follows_unique": return Math.round(r * 4);
    case "page_video_views": return Math.round(r * 120);
    default: return null;
  }
}

const ACT = { id: "act_901", account_id: "901", name: "Mock Dental Ads", currency: "GBP", timezone_name: "Europe/London", account_status: 1, business: { id: "b1", name: "Mock Agency Portfolio" } };
const CAMPAIGNS = [
  { id: "c1", name: "Leads — Implants", status: "ACTIVE", effective_status: "ACTIVE", objective: "OUTCOME_LEADS", daily_budget: "5000" },
  { id: "c2", name: "Sales — Whitening kits", status: "PAUSED", effective_status: "PAUSED", objective: "OUTCOME_SALES", lifetime_budget: "300000" },
];
const ADSETS = [{ id: "s1", name: "London 25-55", campaign_id: "c1", status: "ACTIVE", daily_budget: "2500" }, { id: "s2", name: "Lookalike buyers", campaign_id: "c2", status: "PAUSED" }];
const ADS = [{ id: "a1", name: "Implant video", adset_id: "s1", campaign_id: "c1", status: "ACTIVE" }, { id: "a2", name: "Kit carousel", adset_id: "s2", campaign_id: "c2", status: "PAUSED" }];
// Same numbers for a campaign, its ad set and its ad (1:1 structure keeps expectations simple).
function adRow(campaign, day) {
  const r = seed(campaign + day);
  const impressions = Math.round(1000 + r * 500);
  const clicks = Math.round(30 + r * 20);
  const leads = campaign === "c1" ? Math.round(2 + r * 3) : 0;
  const purchases = campaign === "c2" ? Math.round(1 + r * 2) : 0;
  return { spend: (Math.round((20 + r * 30) * 100) / 100).toFixed(2), impressions: String(impressions), reach: String(Math.round(impressions * 0.7)), clicks: String(clicks), inline_link_clicks: String(Math.round(clicks * 0.8)), leads, purchases };
}
function actions(a) {
  const out = [];
  // Meta reports the de-duplicated "lead" AND the specific lead types — adding them up would double count.
  if (a.leads) out.push({ action_type: "lead", value: String(a.leads) }, { action_type: "onsite_conversion.lead_grouped", value: String(a.leads) });
  if (a.purchases) out.push({ action_type: "omni_purchase", value: String(a.purchases) }, { action_type: "purchase", value: String(a.purchases) }, { action_type: "offsite_conversion.fb_pixel_purchase", value: String(a.purchases) });
  out.push({ action_type: "video_view", value: "7" });
  return out;
}
const values = (a) => (a.purchases ? [{ action_type: "omni_purchase", value: String(a.purchases * 40) }, { action_type: "purchase", value: String(a.purchases * 40) }] : []);

// Public Ad Library entries for the competitor page 777001 (3 commercial, 1 political/issue ad with published ranges).
const ADLIB = [
  { id: "900001", page_id: "777001", page_name: "Rival One Dental", ad_creation_time: "2026-10-01", ad_delivery_start_time: "2026-10-02", ad_creative_bodies: ["Free whitening consultation this month — book today!", "Free whitening consultation this month — book today!"], ad_creative_link_titles: ["Book your free consultation"], ad_creative_link_descriptions: ["0% financing available"], ad_creative_link_captions: ["RIVAL-ONE.EXAMPLE"], publisher_platforms: ["FACEBOOK", "INSTAGRAM"], languages: ["en"], eu_total_reach: 15400 },
  { id: "900002", page_id: "777001", page_name: "Rival One Dental", ad_creation_time: "2026-11-10", ad_delivery_start_time: "2026-11-11", ad_creative_bodies: ["Dental implants from £1,999. 0% financing available."], ad_creative_link_titles: ["Implants with 0% financing", "{{product.name}}"], ad_creative_link_captions: ["rival-one.example/implants"], publisher_platforms: ["FACEBOOK"], languages: ["en"] },
  { id: "900003", page_id: "777001", page_name: "Rival One Dental", ad_creation_time: "2026-06-01", ad_delivery_start_time: "2026-06-01", ad_delivery_stop_time: "2026-07-15", ad_creative_bodies: ["Summer smile offer: whitening £199"], ad_creative_link_titles: ["Summer whitening offer"], publisher_platforms: ["INSTAGRAM"], languages: ["en"] },
  { id: "900004", page_id: "777001", page_name: "Rival One Dental", ad_creation_time: "2026-09-01", ad_delivery_start_time: "2026-09-01", ad_delivery_stop_time: "2026-09-30", ad_creative_bodies: ["Support fluoride in our water — sign the petition"], publisher_platforms: ["FACEBOOK"], languages: ["en"], currency: "GBP", spend: { lower_bound: "100", upper_bound: "199" }, impressions: { lower_bound: "10000", upper_bound: "14999" } },
];

const TOKEN_EXPIRES =Math.floor(Date.now() / 1000) + 60 * 864e2; // 60 days
function tokenInfo(t) {
  if (t === "meta-system-token-full") return { scopes: ["pages_show_list", "pages_read_engagement", "read_insights", "pages_manage_posts", "business_management", "ads_read"], expires_at: 0, type: "SYSTEM_USER" };
  if (t === "meta-system-token-noads") return { scopes: ["pages_show_list", "pages_read_engagement", "read_insights", "pages_manage_posts"], expires_at: 0, type: "SYSTEM_USER" };
  if (/^meta-long-\d+$/.test(t)) return { scopes: ["pages_show_list", "pages_read_engagement", "read_insights", "pages_manage_posts", "business_management", "ads_read", "public_profile"], expires_at: TOKEN_EXPIRES, type: "USER" };
  return null;
}
const isUserToken = (t) => !!tokenInfo(t) && !revoked.has(t);
const isPageToken = (t) => /^page-token-50[12]$/.test(t) && !revoked.has("all-pages");

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  const raw = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);
  const ctype = req.headers["content-type"] ?? "";
  const form = ctype.includes("application/x-www-form-urlencoded") ? new URLSearchParams(raw.toString()) : null;
  const param = (k) => url.searchParams.get(k) ?? form?.get(k) ?? (ctype.includes("multipart/form-data") ? multipartField(raw.toString("latin1"), k) : null);

  // ── test helpers ──
  if (p === "/__state") return json(res, 200, { published, deleted: [...deleted], revoked: [...revoked], deletedPhotos: [...deletedPhotos] });
  if (p === "/__reset") {
    published.length = 0;
    deleted.clear();
    videos.clear();
    deletedPhotos.clear();
    revoked.clear();
    codes.clear();
    return json(res, 200, { ok: true });
  }
  if (p === "/__revoke-pages") { revoked.add("all-pages"); return json(res, 200, {}); }
  if (p === "/__expected/ads") {
    const since = url.searchParams.get("since");
    const until = url.searchParams.get("until");
    const t = { spend: 0, impressions: 0, clicks: 0, leads: 0, purchases: 0, value: 0 };
    for (const d of days(since, nextDay(until))) for (const c of ["c1", "c2"]) {
      const a = adRow(c, d);
      t.spend += Number(a.spend); t.impressions += Number(a.impressions); t.clicks += Number(a.clicks); t.leads += a.leads; t.purchases += a.purchases; t.value += a.purchases * 40;
    }
    t.spend = Math.round(t.spend * 100) / 100;
    return json(res, 200, t);
  }

  // ── Facebook Login ──
  if (p === "/dialog/oauth") {
    const code = "mcode-" + Math.random().toString(36).slice(2);
    codes.add(code);
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state"));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (!p.startsWith("/graph")) return json(res, 404, { error: { message: "no route" } });
  const g = p.slice("/graph".length);

  if (g === "/oauth/access_token") {
    if (url.searchParams.get("client_id") !== APP_ID || url.searchParams.get("client_secret") !== SECRET) return err(res, 400, 101, "Error validating application");
    if (url.searchParams.get("grant_type") === "fb_exchange_token") {
      if (!/^meta-short-\d+$/.test(url.searchParams.get("fb_exchange_token") ?? "")) return err(res, 400, 190, "Invalid OAuth access token");
      return json(res, 200, { access_token: `meta-long-${++seq}`, token_type: "bearer", expires_in: 5184000 });
    }
    const code = url.searchParams.get("code");
    if (!codes.has(code)) return err(res, 400, 100, "Invalid verification code format.");
    codes.delete(code);
    return json(res, 200, { access_token: `meta-short-${++seq}`, token_type: "bearer", expires_in: 3600 });
  }

  // Every other call must carry a token + a correct appsecret_proof.
  const token = param("access_token") ?? "";
  if (createHmac("sha256", SECRET).update(token).digest("hex") !== param("appsecret_proof")) return err(res, 400, 100, "Invalid appsecret_proof provided in the API argument");
  if (g === "/debug_token") {
    if (token !== `${APP_ID}|${SECRET}`) return err(res, 400, 190, "Invalid app token");
    const t = url.searchParams.get("input_token");
    const info = tokenInfo(t);
    if (!info || revoked.has(t)) return json(res, 200, { data: { is_valid: false, app_id: APP_ID } });
    return json(res, 200, { data: { is_valid: true, app_id: APP_ID, user_id: "u1", ...info } });
  }

  // ── Ad Library (ads_archive) — identity-confirmed developer token ──
  if (g === "/ads_archive") {
    if (token !== "adlib-token") return err(res, 400, 190, "Invalid OAuth access token");
    const countries = url.searchParams.get("ad_reached_countries");
    if (!countries || !/^\[.*\]$/.test(countries)) return err(res, 400, 100, "(#100) The parameter ad_reached_countries is required");
    const pageIds = JSON.parse(url.searchParams.get("search_page_ids") ?? "[]");
    if (!pageIds.length && !url.searchParams.get("search_terms")) return err(res, 400, 100, "(#100) search_terms or search_page_ids is required");
    const all = pageIds.includes("777001") || /rival/i.test(url.searchParams.get("search_terms") ?? "") ? ADLIB : [];
    const after = Number(url.searchParams.get("after") ?? 0);
    const slice = all.slice(after, after + 2);
    const nextUrl = after + 2 < all.length ? (() => { const n = new URL(`http://localhost:${PORT}${req.url}`); n.searchParams.set("after", String(after + 2)); return n.toString(); })() : undefined;
    return json(res, 200, { data: slice.map((a) => ({ ...a, ad_snapshot_url: `https://www.facebook.com/ads/archive/render_ad/?id=${a.id}&access_token=${token}` })), paging: nextUrl ? { cursors: { after: String(after + 2) }, next: nextUrl } : {} });
  }

  const page = Object.values(PAGES).find((x) => token === `page-token-${x.id}`);
  if (page && !isPageToken(token)) return err(res, 400, 190, "Error validating access token: The session has been invalidated because the user changed their password or Facebook has changed the session for security reasons.");
  if (!page && !isUserToken(token)) return err(res, 400, 190, "Error validating access token: Session has expired.");

  // ── user-token endpoints ──
  if (g === "/me" && !page) return json(res, 200, { id: "u1", name: "Client Marketing Admin" });
  if (g === "/me/permissions" && req.method === "DELETE") { revoked.add(token); return json(res, 200, { success: true }); }
  if (g === "/me/accounts") return json(res, 200, { data: Object.values(PAGES) });
  if (g === "/me/businesses") return json(res, 200, { data: [{ id: "b1", name: "Mock Agency Portfolio" }] });
  if (g === "/b1/owned_pages") return json(res, 200, { data: [{ id: "501" }] });
  if (g === "/b1/client_pages") return json(res, 200, { data: [] });
  if (g === "/me/adaccounts") return json(res, 200, { data: [ACT] });
  const pg = g.match(/^\/(50[12])$/);
  if (pg && !page) {
    const fields = url.searchParams.get("fields") ?? "";
    return json(res, 200, { ...PAGES[pg[1]], ...(fields.includes("access_token") ? { access_token: `page-token-${pg[1]}` } : {}) });
  }

  // ── ads (user token) ──
  if (!page && g === "/act_901") return json(res, 200, ACT);
  if (!page && g === "/act_901/campaigns") return json(res, 200, { data: CAMPAIGNS });
  if (!page && g === "/act_901/adsets") return json(res, 200, { data: ADSETS });
  if (!page && g === "/act_901/ads") return json(res, 200, { data: ADS });
  if (!page && g === "/act_901/insights") {
    const level = url.searchParams.get("level");
    const tr = JSON.parse(url.searchParams.get("time_range") ?? "{}");
    if (url.searchParams.get("time_increment") !== "1") return err(res, 400, 100, "time_increment must be 1 in this mock");
    const rows = [];
    for (const d of days(tr.since, nextDay(tr.until))) for (const c of CAMPAIGNS) {
      const a = adRow(c.id, d);
      const s = ADSETS.find((x) => x.campaign_id === c.id);
      const ad = ADS.find((x) => x.campaign_id === c.id);
      rows.push({ date_start: d, date_stop: d, campaign_id: c.id, campaign_name: c.name, ...(level !== "campaign" ? { adset_id: s.id } : {}), ...(level === "ad" ? { ad_id: ad.id } : {}), spend: a.spend, impressions: a.impressions, reach: a.reach, clicks: a.clicks, inline_link_clicks: a.inline_link_clicks, actions: actions(a), action_values: values(a) });
    }
    // One deleted campaign that still has spend in insights (must be kept, flagged removed). Like the real API,
    // account-level insights only include DELETED/ARCHIVED objects when filtering on effective_status asks for them.
    const oldDay = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
    const wantsDeleted = /DELETED/.test(url.searchParams.get("filtering") ?? "") && /ARCHIVED/.test(url.searchParams.get("filtering") ?? "");
    if (level === "campaign" && wantsDeleted && oldDay >= tr.since && oldDay <= tr.until) rows.push({ date_start: oldDay, date_stop: oldDay, campaign_id: "c-old", campaign_name: "Old archived campaign", spend: "1.00", impressions: "10", clicks: "1" });
    // paging: two pages
    const offset = Number(url.searchParams.get("after") ?? 0);
    const limit = 50;
    const slice = rows.slice(offset, offset + limit);
    const next = offset + limit < rows.length ? (() => { const n = new URL(`http://localhost:${PORT}${req.url}`); n.searchParams.set("after", String(offset + limit)); return n.toString(); })() : undefined;
    return json(res, 200, { data: slice, paging: next ? { next } : {} });
  }

  // ── page-token endpoints ──
  if (page && g === `/${page.id}`) return json(res, 200, page);
  if (page && g === `/${page.id}/insights`) {
    const metric = url.searchParams.get("metric");
    if (RETIRED.has(metric)) return err(res, 400, 100, `(#100) The value must be a valid insights metric`);
    const since = url.searchParams.get("since");
    const until = url.searchParams.get("until");
    if ((new Date(until) - new Date(since)) / 864e5 > 93) return err(res, 400, 100, "(#100) There cannot be more than 93 days between since and until");
    const vals = [...days(since, until)].map((d) => ({ value: pageMetric(metric, d), end_time: `${nextDay(d)}T08:00:00+0000` }));
    return json(res, 200, { data: [{ name: metric, period: "day", values: vals, title: metric, id: `${page.id}/insights/${metric}/day` }] });
  }
  if (page && g === `/${page.id}/published_posts`) {
    const base = [
      { id: `${page.id}_9001`, message: "Posted directly on Facebook", created_time: new Date(Date.now() - 3 * 864e5).toISOString(), permalink_url: `https://www.facebook.com/${page.id}/posts/9001`, shares: { count: 4 }, reactions: { summary: { total_count: 25 } }, comments: { summary: { total_count: 6 } } },
      { id: `${page.id}_9002`, message: "Another organic post", created_time: new Date(Date.now() - 10 * 864e5).toISOString(), permalink_url: `https://www.facebook.com/${page.id}/posts/9002`, reactions: { summary: { total_count: 3 } }, comments: { summary: { total_count: 0 } } },
    ];
    const ours = published.filter((x) => x.page === page.id && !deleted.has(x.id)).map((x) => ({ id: x.id, message: x.message, created_time: x.created_time, permalink_url: `https://www.facebook.com/${page.id}/posts/${x.id.split("_")[1]}`, reactions: { summary: { total_count: 11 } }, comments: { summary: { total_count: 2 } }, shares: { count: 1 } }));
    return json(res, 200, { data: [...ours, ...base.filter((b) => !deleted.has(b.id))] });
  }
  const postIns = g.match(/^\/(50[12]_\d+)\/insights$/);
  if (page && postIns) {
    const metrics = (url.searchParams.get("metric") ?? "").split(",");
    if (metrics.some((m) => RETIRED.has(m))) return err(res, 400, 100, "(#100) The value must be a valid insights metric");
    const v = { post_impressions_unique: 480, post_impressions: 700, post_clicks: 35, post_video_views: 0 };
    return json(res, 200, { data: metrics.map((m) => ({ name: m, period: "lifetime", values: [{ value: v[m] ?? 0 }] })) });
  }
  // publishing
  if (page && req.method === "POST" && [`/${page.id}/feed`, `/${page.id}/photos`, `/${page.id}/videos`].includes(g)) {
    if (!page.tasks.includes("CREATE_CONTENT")) return err(res, 403, 200, "(#200) The user hasn't authorized the application to perform this action (needs pages_manage_posts and CREATE_CONTENT on the page)");
    const kind = g.split("/").pop();
    if (kind !== "feed" && !ctype.includes("multipart/form-data")) return err(res, 400, 100, "Media must be uploaded as multipart 'source'");
    if (kind !== "feed" && !raw.toString("latin1").includes('name="source"')) return err(res, 400, 324, "Requires upload file");
    const n = ++seq;
    if (kind === "photos" && param("published") === "false") return json(res, 200, { id: `photo_${n}` });
    const attached = [...(form?.keys() ?? [])].filter((k) => k.startsWith("attached_media"));
    const rec = { id: `${page.id}_${n}`, page: page.id, kind, message: param("message") ?? param("caption") ?? param("description") ?? "", link: param("link"), photos: attached.length, created_time: new Date().toISOString() };
    published.push(rec);
    if (kind === "photos") return json(res, 200, { id: `photo_${n}`, post_id: rec.id });
    // Like the real API, /videos answers with the VIDEO id; the feed post id is `post_id` on the video object.
    if (kind === "videos") { videos.set(`v${n}`, rec.id); return json(res, 200, { id: `v${n}` }); }
    return json(res, 200, { id: rec.id });
  }
  const vid = g.match(/^\/(v\d+)$/);
  if (page && vid && videos.has(vid[1])) return json(res, 200, { id: vid[1], post_id: videos.get(vid[1]) });
  const photo = g.match(/^\/(photo_\d+)$/);
  if (page && photo && req.method === "DELETE") { deletedPhotos.add(photo[1]); return json(res, 200, { success: true }); }
  const one = g.match(/^\/(50[12]_\d+)$/);
  if (page && one) {
    if (req.method === "DELETE") { deleted.add(one[1]); return json(res, 200, { success: true }); }
    return json(res, 200, { id: one[1], permalink_url: `https://www.facebook.com/${one[1].replace("_", "/posts/")}` });
  }
  err(res, 400, 100, `Mock has no route for ${req.method} ${g}`);
});

function multipartField(body, name) {
  const m = body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`));
  return m ? m[1] : null;
}

server.listen(PORT, () => console.log(`Mock Meta APIs listening on http://localhost:${PORT}`));
