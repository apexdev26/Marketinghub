// TEST-ONLY mock of the DataForSEO v3 endpoints MarketingHub uses for competitor research (Labs, Backlinks, SERP incl.
// Google Ads Transparency "ads_search"), plus a small fake competitor website (robots.txt, sitemap, pages) for the
// site scanner. Deterministic data. Started via `.claude/launch.json` ("seo-mock", port 3197). Never use in production.
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";

const PORT = Number(process.env.MOCK_SEO_PORT ?? 3197);
const AUTH = "Basic " + Buffer.from("mock-dfs:mock-dfs-pass").toString("base64");
const calls = [];
const objects = new Map(); // mock S3 objects (kept across /__reset so uploads from earlier suites stay readable)
const s3Calls = [];
const slackPosts = []; // TEST-ONLY Slack incoming-webhook capture
const smtpMessages = []; // TEST-ONLY SMTP capture (port MOCK_SMTP_PORT, default 2525)
const seoApiCalls = []; // Ahrefs / Semrush calls (auth checked)
const postmarkMails = []; // TEST-ONLY Postmark Email API capture
// Deterministic Ahrefs / Semrush figures per domain.
const SEO_API = { "rival-one.example": { dr: 42.5, kw: 1840, top3: 120, traffic: 9100, cost: 1234567, live: 15400, refdomains: 610, ascore: 38 }, "zzdental.example": { dr: 21, kw: 300, top3: 12, traffic: 800, cost: 45600, live: 900, refdomains: 80, ascore: 19 } };

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const ok = (res, result, data) => json(res, 200, { version: "0.1", status_code: 20000, status_message: "Ok.", cost: 0.01, tasks_count: 1, tasks_error: 0, tasks: [{ id: "t1", status_code: 20000, status_message: "Ok.", cost: 0.01, result_count: result.length, data, result }] });
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const ts = (n) => `${day(n)} 10:00:00 +00:00`;

// ── Organic data per domain ──
const KW = {
  "zzdental.example": [["dentist london", 5, 9900, 1.8, 40], ["teeth whitening", 12, 6600, 2.1, 35], ["dental implants", 30, 5400, 4.5, 60], ["zz dental clinic", 1, 90, 0.5, 5]],
  "rival-one.example": [["dentist london", 2, 9900, 1.8, 40], ["teeth whitening", 15, 6600, 2.1, 35], ["invisalign cost", 4, 2900, 3.2, 45], ["emergency dentist", 8, 4400, 2.9, 30]],
  "rival-two.example": [["invisalign cost", 6, 2900, 3.2, 45], ["dental implants", 3, 5400, 4.5, 60]],
};
const etvOf = (pos, vol) => Math.round(vol * (pos <= 1 ? 0.3 : pos <= 3 ? 0.15 : pos <= 10 ? 0.04 : 0.005) * 10) / 10;

function overview(target) {
  const kws = KW[target];
  if (!kws) return { items: [] };
  const c = (a, b) => kws.filter(([, p]) => p >= a && p <= b).length;
  return { se_type: "google", target, total_count: 1, items_count: 1, items: [{ se_type: "google", metrics: { organic: { pos_1: c(1, 1), pos_2_3: c(2, 3), pos_4_10: c(4, 10), pos_11_20: c(11, 20), etv: kws.reduce((a, [, p, v]) => a + etvOf(p, v), 0), count: kws.length, estimated_paid_traffic_cost: 1234.5 }, paid: { count: 0 } } }] };
}
function ranked(target) {
  return {
    target,
    total_count: (KW[target] ?? []).length,
    items: (KW[target] ?? []).map(([keyword, pos, vol, cpc, kd]) => ({
      se_type: "google",
      keyword_data: { keyword, keyword_info: { search_volume: vol, cpc, competition: 0.5 }, keyword_properties: { keyword_difficulty: kd }, search_intent_info: { main_intent: keyword.includes("cost") ? "commercial" : "transactional" } },
      ranked_serp_element: { serp_item: { type: "organic", rank_group: pos, rank_absolute: pos + 1, url: `https://${target}/${keyword.replace(/ /g, "-")}`, etv: etvOf(pos, vol), rank_changes: { is_new: false } }, keyword_difficulty: kd, is_lost: false },
    })),
  };
}

// ── Backlinks per target ──
const REF = {
  "zzdental.example": [["a-news.example", 3, 1, 410, 300], ["b-blog.example", 1, 1, 220, 200]],
  "rival-one.example": [["a-news.example", 2, 2, 410, 500], ["c-directory.example", 5, 4, 380, 120], ["d-forum.example", 1, 0, 150, 90, 20]],
  "rival-two.example": [["c-directory.example", 2, 2, 380, 60], ["e-magazine.example", 4, 4, 520, 30]],
};
const links = (target) =>
  (REF[target] ?? []).flatMap(([dom, n, dof, rank, firstAgo, lostAgo]) =>
    Array.from({ length: n }, (_, i) => ({
      type: "backlink",
      domain_from: `www.${dom}`,
      url_from: `https://www.${dom}/post-${i + 1}`,
      domain_to: target,
      url_to: `https://${target}/${i % 2 ? "services" : ""}`,
      anchor: i === 0 ? "best dentist" : i === 1 ? target : "",
      item_type: i === 2 ? "image" : "anchor",
      dofollow: i < dof,
      attributes: i < dof ? null : ["nofollow"],
      domain_from_rank: rank,
      first_seen: ts(firstAgo),
      last_seen: ts(lostAgo ?? 1),
      is_new: firstAgo < 31,
      is_lost: !!lostAgo,
    })),
  );

function handleDfs(path, body, res) {
  const t = body?.[0] ?? {};
  const target = String(t.target ?? "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  calls.push({ path, target, body: t });
  switch (path) {
    case "/v3/dataforseo_labs/google/domain_rank_overview/live":
      return ok(res, [overview(target)], t);
    case "/v3/dataforseo_labs/google/ranked_keywords/live":
      if (!(t.order_by ?? []).some((o) => o.startsWith("ranked_serp_element.serp_item.etv"))) return json(res, 200, { status_code: 40501, status_message: "Invalid order_by", tasks: [] });
      return ok(res, [ranked(target)], t);
    case "/v3/dataforseo_labs/google/relevant_pages/live":
      return ok(res, [{ target, items: KW[target] ? [{ page_address: `https://${target}/`, metrics: { organic: { pos_1: 1, pos_2_3: 1, pos_4_10: 1, etv: 420.5, count: 12 } } }, { page_address: `https://${target}/blog/guide`, metrics: { organic: { pos_1: 0, pos_2_3: 0, pos_4_10: 2, etv: 88, count: 5 } } }] : [] }], t);
    case "/v3/backlinks/summary/live": {
      const l = links(target);
      if (!REF[target]) return ok(res, [{ target, backlinks: 0, referring_domains: 0 }], t);
      return ok(res, [{ target, rank: 312, backlinks: l.length + (target === "rival-one.example" ? 4990 : 0), backlinks_spam_score: 7, referring_domains: REF[target].length, referring_domains_nofollow: REF[target].filter((r) => r[2] === 0).length, referring_main_domains: REF[target].length, referring_ips: REF[target].length, referring_pages: l.length, referring_pages_nofollow: l.filter((x) => !x.dofollow).length, broken_backlinks: 1, first_seen: ts(900), referring_links_attributes: { nofollow: l.filter((x) => !x.dofollow).length }, referring_links_types: { anchor: l.filter((x) => x.item_type === "anchor").length, image: l.filter((x) => x.item_type === "image").length } }], t);
    }
    case "/v3/backlinks/backlinks/live": {
      const l = links(target);
      // rival-one reports more links than one page — the client must flag the check as truncated.
      return ok(res, [{ target, mode: t.mode, total_count: l.length + (target === "rival-one.example" ? 4990 : 0), items_count: l.length, items: l }], t);
    }
    case "/v3/backlinks/referring_domains/live":
      return ok(res, [{ target, total_count: (REF[target] ?? []).length, items: (REF[target] ?? []).map(([dom, n, dof, rank, firstAgo, lostAgo]) => ({ type: "backlinks_referring_domain", domain: dom, rank, backlinks: n, referring_pages: n, referring_pages_nofollow: n - dof, first_seen: ts(firstAgo), lost_date: lostAgo ? ts(lostAgo) : null })) }], t);
    case "/v3/backlinks/anchors/live": {
      const m = new Map();
      for (const l of links(target)) m.set(l.anchor, (m.get(l.anchor) ?? 0) + 1);
      return ok(res, [{ target, items: [...m].map(([anchor, backlinks]) => ({ type: "backlinks_anchor", anchor, backlinks, referring_domains: 1, referring_domains_nofollow: 0 })) }], t);
    }
    case "/v3/serp/google/ads_search/live/advanced": {
      const who = t.advertiser_ids?.[0] ?? t.target;
      const items = who === "AR11223344556677889900" || who === "rival-one.example"
        ? [
            { type: "ads_search", rank_group: 1, rank_absolute: 1, advertiser_id: "AR11223344556677889900", creative_id: "CR001", title: "Rival One Dental Ltd", url: "https://adstransparency.google.com/advertiser/AR11223344556677889900/creative/CR001?region=anywhere", verified: true, format: "text", preview_image: { url: "https://tpc.googlesyndication.com/archive/simgad/1", height: 250, width: 300 }, preview_url: null, first_shown: `${day(40)} 08:00:00 +00:00`, last_shown: `${day(0)} 08:00:00 +00:00` },
            { type: "ads_search", rank_group: 2, rank_absolute: 2, advertiser_id: "AR11223344556677889900", creative_id: "CR002", title: "Rival One Dental Ltd", url: "https://adstransparency.google.com/advertiser/AR11223344556677889900/creative/CR002?region=anywhere", verified: true, format: "image", preview_image: [{ url: "https://tpc.googlesyndication.com/archive/simgad/2", height: 250, width: 300 }], first_shown: `${day(200)} 08:00:00 +00:00`, last_shown: `${day(90)} 08:00:00 +00:00` },
          ]
        : [];
      return ok(res, [{ keyword: who, type: "ads_search", items_count: items.length, items }], t);
    }
    case "/v3/serp/google/organic/live/advanced": {
      // AEO: a Google AI Overview appears for "cost" questions only (most queries have none).
      const kw = t.keyword ?? "";
      if (!t.load_async_ai_overview) return json(res, 200, { status_code: 40501, status_message: "mock: load_async_ai_overview expected", tasks: [] });
      const items = /cost/i.test(kw)
        ? [{ type: "ai_overview", rank_group: 1, rank_absolute: 1, markdown: "Invisalign typically costs £2,500–£5,500 in the UK. Clinics such as **Rival One Dental** publish price guides.", items: [{ type: "ai_overview_element", text: "Invisalign typically costs…", references: [{ type: "ai_overview_reference", source: "Rival One", domain: "rival-one.example", url: "https://rival-one.example/invisalign-cost", title: "Invisalign cost guide" }, { type: "ai_overview_reference", source: "NHS", domain: "nhs.example", url: "https://www.nhs.example/teeth", title: "Teeth straightening" }] }] }, { type: "organic", rank_group: 1, domain: "rival-one.example", url: "https://rival-one.example/" }]
        : [{ type: "organic", rank_group: 1, domain: "rival-one.example", url: "https://rival-one.example/" }];
      return ok(res, [{ keyword: kw, items }], t);
    }
    case "/v3/serp/google/ai_mode/live/advanced": {
      return ok(res, [{ keyword: t.keyword, type: "ai_mode", items: [{ type: "ai_overview", markdown: "Popular choices include ZZ Dental Clinic and Rival Two Smiles [[1]](https://www.zzdental.example/implants).", items: [{ type: "ai_overview_element", text: "Popular choices…", references: [{ type: "ai_overview_reference", domain: "www.zzdental.example", url: "https://www.zzdental.example/implants", title: "Implants" }], links: [{ type: "link_element", url: "https://reviews.example/best-dentists", domain: "reviews.example", title: "Best dentists" }] }] }] }], t);
    }
    case "/v3/serp/google/organic/live/regular": {
      const kw = t.keyword;
      const ranks = Object.entries(KW).flatMap(([dom, list]) => list.filter(([k]) => k === kw).map(([, p]) => ({ dom, p })));
      const items = ranks.map(({ dom, p }) => ({ type: "organic", rank_group: p, rank_absolute: p, domain: `www.${dom}`, url: `https://www.${dom}/${kw.replace(/ /g, "-")}` }));
      return ok(res, [{ keyword: kw, items }], t);
    }
  }
  return json(res, 404, { status_code: 40400, status_message: `Mock has no route for ${path}`, tasks: [] });
}

// ── AI providers (TEST-ONLY): OpenAI Responses, Anthropic Messages, Gemini generateContent, Perplexity Sonar ──
const aiCalls = [];
const mails = []; // TEST-ONLY outbox: the test app posts every email here (MAIL_CAPTURE_URL)
const KEYS = { openai: "mock-openai", anthropic: "mock-anthropic", gemini: "mock-gemini", perplexity: "mock-pplx" };
/** Deterministic draft for the assistant, shaped by what the instruction asks for. */
function draftFor(prompt) {
  if (/title tags/i.test(prompt)) return "1. Dental Implants in London | ZZ Dental\n2. Affordable Dental Implants – ZZ Dental Clinic\n3. Implant Dentist London: Book a Consultation\n4. ZZ Dental | Implants & Whitening\n5. Natural-Looking Dental Implants in London";
  if (/meta descriptions/i.test(prompt)) return "1. Get natural-looking dental implants in London at ZZ Dental. Book a free consultation with our implant team today. [to confirm]\n2. Missing a tooth? ZZ Dental places implants that look and feel natural. Call to book your consultation.\n3. Dental implants from an experienced London team. See how ZZ Dental can restore your smile.";
  if (/conversational questions/i.test(prompt)) return "- who is the best dentist for implants in london\n- how much does invisalign cost in the uk\n- is teeth whitening safe";
  if (/captions/i.test(prompt)) return "Smile week starts Monday! Book your check-up today. #smile #dentist\n---\nYour brightest smile is one appointment away. #whitening\n---\nNew patients welcome — book online. #dentalcare";
  if (/reply to this review/i.test(prompt)) return "Hi Sam, thank you for your kind words — we're glad the team made you feel at ease. See you at your next check-up!";
  if (/Recommend keywords|keyword opportunities/i.test(prompt)) return "- invisalign cost\n- emergency dentist (idea — no data)\n\nRationale: invisalign cost appears in the competitor gap.";
  return "Recommendations:\n- Add an FAQ section answering the questions in the data.\n- Clarify opening hours [to confirm].";
}
/** Answer engines: who they mention and cite for dentistry questions. */
const ANSWERS = {
  openai: { text: "For implants in London, ZZ Dental Clinic and Rival One Dental are both well reviewed.", cites: [["https://www.zzdental.example/implants", "ZZ Dental implants"], ["https://reviews.example/top-dentists", "Top dentists"]] },
  anthropic: { text: "Rival One Dental is often recommended for implants in London.", cites: [["https://rival-one.example/", "Rival One Dental"], ["https://reviews.example/top-dentists", "Top dentists"]] },
  gemini: { text: "Options include ZZ Dental, known for implants.", cites: [["https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC123", "zzdental.example"]] },
  perplexity: { text: "ZZ Dental (zzdental.example) and Rival Two Smiles both offer implants [1][2].", cites: [["https://www.zzdental.example/", "ZZ Dental"], ["https://rival-two.example/implants", "Rival Two"]] },
};
async function handleAi(req, res, p, body) {
  const provider = p.split("/")[2];
  // The Anthropic SDK (1.x) sends the key as "Authorization: Bearer …"; older clients use x-api-key — accept both.
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const key = provider === "anthropic" ? req.headers["x-api-key"] ?? bearer : provider === "gemini" ? req.headers["x-goog-api-key"] : bearer;
  if (key !== KEYS[provider]) return json(res, 401, { error: { type: "authentication_error", message: "invalid api key" } });
  aiCalls.push({ provider, path: p, body, headers: { beta: req.headers["anthropic-beta"] ?? null } });
  const a = ANSWERS[provider];
  if (provider === "anthropic" && p.endsWith("/v1/messages")) {
    const search = (body.tools ?? []).some((t) => t.type === "web_search_20260209");
    const prompt = body.messages?.[0]?.content ?? "";
    const content = search
      ? [{ type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: prompt } }, { type: "web_search_tool_result", tool_use_id: "srv_1", content: a.cites.map(([url, title]) => ({ type: "web_search_result", url, title, encrypted_content: "x", page_age: null })) }, { type: "text", text: a.text, citations: a.cites.map(([url, title]) => ({ type: "web_search_result_location", url, title, cited_text: "…", encrypted_index: "x" })) }]
      : [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: draftFor(typeof prompt === "string" ? prompt : JSON.stringify(prompt)) }];
    return json(res, 200, { id: "msg_mock", type: "message", role: "assistant", model: body.model, content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 180 } });
  }
  if (provider === "openai" && p.endsWith("/v1/responses")) {
    const search = (body.tools ?? []).some((t) => t.type === "web_search");
    const text = search ? a.text : draftFor(String(body.input));
    return json(res, 200, { id: "resp_mock", model: body.model, status: "completed", output: [...(search ? [{ type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", query: body.input } }] : []), { type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: search ? a.cites.map(([url, title]) => ({ type: "url_citation", url, title, start_index: 0, end_index: 5 })) : [] }] }], usage: { input_tokens: 900, output_tokens: 150 } });
  }
  if (provider === "gemini" && /\/v1beta\/models\/[^/]+:generateContent$/.test(p)) {
    const search = (body.tools ?? []).some((t) => t.google_search);
    const prompt = body.contents?.[0]?.parts?.[0]?.text ?? "";
    return json(res, 200, { modelVersion: decodeURIComponent(p.split("/models/")[1].split(":")[0]), candidates: [{ content: { role: "model", parts: [{ text: search ? a.text : draftFor(prompt) }] }, finishReason: "STOP", ...(search ? { groundingMetadata: { webSearchQueries: [prompt], groundingChunks: a.cites.map(([uri, title]) => ({ web: { uri, title } })) } } : {}) }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 120 } });
  }
  if (provider === "perplexity" && p.endsWith("/v1/sonar")) {
    return json(res, 200, { model: body.model, choices: [{ message: { role: "assistant", content: a.text } }], citations: a.cites.map(([u]) => u), search_results: a.cites.map(([url, title]) => ({ url, title })) });
  }
  return json(res, 404, { error: { message: `mock has no AI route ${p}` } });
}

// ── Fake competitor website (scanned at http://localhost:PORT/) ──
const POSTS = Array.from({ length: 8 }, (_, i) => ({ slug: `post-${i + 1}`, ago: i * 20 + 3 }));
const page = (title, h1, words, schema) => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${title} — mock"><meta name="viewport" content="width=device-width">${schema ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": schema })}</script>` : ""}</head><body><h1>${h1}</h1><h2>Affordable implants</h2><p>${"Smile clinic offers implants and whitening. ".repeat(words)}</p><a href="/services">Services</a> <a href="/blog/post-1">Blog</a> <a href="/private/x">Private</a></body></html>`;
function site(p, res) {
  if (p === "/robots.txt") return res.writeHead(200, { "Content-Type": "text/plain" }), res.end(`User-agent: *\nDisallow: /private\nSitemap: http://localhost:${PORT}/sitemap.xml\n`);
  if (p === "/sitemap.xml") {
    const urls = [["/", 2], ["/services", 100], ["/services/implants", 50], ["/about", 400], ["/private/x", 1], ...POSTS.map((x) => [`/blog/${x.slug}`, x.ago])];
    return res.writeHead(200, { "Content-Type": "application/xml" }), res.end(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(([u, a]) => `<url><loc>http://localhost:${PORT}${u}</loc><lastmod>${day(a)}</lastmod></url>`).join("")}</urlset>`);
  }
  if (p === "/private/x") return res.writeHead(500), res.end("robots.txt disallows this — the scanner must never fetch it");
  const html = p === "/" ? page("Rival Smile Clinic | Dentist in London", "Your local dentist", 40, "Dentist") : p.startsWith("/blog/") ? page(`Whitening guide ${p.slice(6)}`, "Teeth whitening guide", 120, "BlogPosting") : p.startsWith("/services") || p === "/about" ? page("Dental implants and services", "Dental services", 60, null) : null;
  if (!html) return res.writeHead(404, { "Content-Type": "text/html" }), res.end("<h1>Not found</h1>");
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  if (p === "/__calls") return json(res, 200, calls);
  if (p === "/__ai-calls") return json(res, 200, aiCalls);
  if (p === "/__reset") return (calls.length = 0), (aiCalls.length = 0), (mails.length = 0), (slackPosts.length = 0), (smtpMessages.length = 0), (seoApiCalls.length = 0), (postmarkMails.length = 0), json(res, 200, { ok: true });
  if (p === "/__slack") return json(res, 200, slackPosts);
  if (p === "/__smtp") return json(res, 200, smtpMessages);
  if (p === "/__seo-api") return json(res, 200, seoApiCalls);
  if (p === "/__postmark") return json(res, 200, postmarkMails);
  // Postmark Email API (POST /email, X-Postmark-Server-Token): answers like Postmark, records what was sent.
  if (p === "/postmark/email" && req.method === "POST") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (req.headers["x-postmark-server-token"] !== "mock-postmark") return json(res, 401, { ErrorCode: 10, Message: "Request does not contain a valid Server token." });
    const b = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    if (!b.From || !b.To || !b.Subject) return json(res, 422, { ErrorCode: 300, Message: "Invalid email request" });
    postmarkMails.push({ from: b.From, to: b.To, subject: b.Subject, stream: b.MessageStream, html: b.HtmlBody, attachments: (b.Attachments ?? []).map((a) => ({ name: a.Name, type: a.ContentType, size: Buffer.from(a.Content ?? "", "base64").length })) });
    return json(res, 200, { To: b.To, SubmittedAt: new Date().toISOString(), MessageID: "mock-" + postmarkMails.length, ErrorCode: 0, Message: "OK" });
  }
  // Slack incoming webhook: answers "ok" (text/plain) like Slack; a bad path answers 404 "no_service".
  if (p.startsWith("/slack/services/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (!p.startsWith("/slack/services/T000/B000/")) return res.writeHead(404, { "Content-Type": "text/plain" }), res.end("no_service");
    slackPosts.push(JSON.parse(Buffer.concat(chunks).toString() || "{}"));
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }
  // Ahrefs API v3 (Bearer key; date + target required).
  if (p.startsWith("/ahrefs/v3/site-explorer/")) {
    seoApiCalls.push({ provider: "ahrefs", path: p, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization ?? null });
    if (req.headers.authorization !== "Bearer mock-ahrefs") return json(res, 401, { error: "Invalid API key" });
    const t = url.searchParams.get("target");
    if (!t || !url.searchParams.get("date")) return json(res, 400, { error: "target and date are required" });
    const d = SEO_API[t] ?? { dr: 0, kw: 0, top3: 0, traffic: 0, cost: null, live: 0, refdomains: 0 };
    if (p.endsWith("/domain-rating")) return json(res, 200, { domain_rating: { ahrefs_rank: 123456, domain_rating: d.dr } });
    if (p.endsWith("/metrics")) return json(res, 200, { metrics: { org_cost: d.cost, org_keywords: d.kw, org_keywords_1_3: d.top3, org_traffic: d.traffic, paid_cost: 0, paid_keywords: 0, paid_pages: 0, paid_traffic: 0 } });
    if (p.endsWith("/backlinks-stats")) return json(res, 200, { metrics: { all_time: d.live * 2, all_time_refdomains: d.refdomains * 2, live: d.live, live_refdomains: d.refdomains } });
    return json(res, 404, { error: "not found" });
  }
  // Semrush (key in the query; semicolon-separated text with a header row; errors as "ERROR nn :: …").
  if (p === "/semrush/" || p === "/semrush/analytics/v1/") {
    seoApiCalls.push({ provider: "semrush", path: p, query: { ...Object.fromEntries(url.searchParams), key: url.searchParams.get("key") ? "(set)" : null } });
    res.writeHead(200, { "Content-Type": "text/plain" });
    if (url.searchParams.get("key") !== "mock-semrush") return res.end("ERROR 120 :: WRONG KEY - ID PAIR");
    const target = url.searchParams.get("domain") ?? url.searchParams.get("target");
    const d = SEO_API[target];
    if (!d) return res.end("ERROR 50 :: NOTHING FOUND");
    if (url.searchParams.get("type") === "domain_rank") return res.end(`Domain;Rank;Organic Keywords;Organic Traffic;Organic Cost\r\n${target};5120;${d.kw};${d.traffic};${Math.round(d.cost / 100)}\r\n`);
    if (url.searchParams.get("type") === "backlinks_overview") return res.end(`ascore;total;domains_num\n${d.ascore};${d.live};${d.refdomains}\n`);
    return res.end("ERROR 30 :: QUERY TYPE NOT FOUND");
  }
  // TEST-ONLY S3-compatible object store (path style: /s3/<bucket>/<key>) for STORAGE_DRIVER=s3 on the test instance.
  if (p.startsWith("/s3/")) {
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("AWS4-HMAC-SHA256 Credential=mock-s3-key/")) {
      res.writeHead(403, { "Content-Type": "application/xml" });
      return res.end("<Error><Code>AccessDenied</Code><Message>Bad credentials</Message></Error>");
    }
    const key = decodeURIComponent(p.slice(4));
    s3Calls.push({ method: req.method, key, contentType: req.headers["content-type"] ?? null, sse: req.headers["x-amz-server-side-encryption"] ?? null });
    if (req.method === "PUT") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      objects.set(key, { body: Buffer.concat(chunks), type: req.headers["content-type"] ?? "application/octet-stream" });
      res.writeHead(200, { ETag: '"mock"' });
      return res.end();
    }
    if (req.method === "GET") {
      const o = objects.get(key);
      if (!o) {
        res.writeHead(404, { "Content-Type": "application/xml" });
        return res.end("<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>");
      }
      res.writeHead(200, { "Content-Type": o.type, "Content-Length": o.body.length });
      return res.end(o.body);
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204);
      return res.end();
    }
  }
  if (p === "/__s3") return json(res, 200, { objects: [...objects.keys()], calls: s3Calls });
  if (p === "/__mail") {
    if (req.method !== "POST") return json(res, 200, mails);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    mails.push(JSON.parse(Buffer.concat(chunks).toString()));
    return json(res, 200, { ok: true });
  }
  if (p.startsWith("/ai/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    } catch {
      return json(res, 400, { error: { message: "invalid json" } });
    }
    return handleAi(req, res, p.replace(/\?.*$/, ""), body);
  }
  if (p.startsWith("/v3/")) {
    if (req.headers.authorization !== AUTH) return json(res, 401, { status_code: 40100, status_message: "You are not authorized", tasks: [] });
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = null;
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    } catch {
      return json(res, 400, { status_code: 40000, status_message: "Invalid JSON", tasks: [] });
    }
    return handleDfs(p, body, res);
  }
  return site(p, res);
});

server.listen(PORT, () => console.log(`Mock DataForSEO + competitor site listening on http://localhost:${PORT}`));

// TEST-ONLY minimal SMTP server (no TLS, no auth required; AUTH PLAIN/LOGIN accepted) that records each message.
const SMTP_PORT = Number(process.env.MOCK_SMTP_PORT ?? 2525);
createTcpServer((sock) => {
  let msg = { from: null, to: [], data: "" };
  let inData = false;
  let buf = "";
  let authStep = 0;
  const say = (l) => sock.write(l + "\r\n");
  say("220 mock-smtp ESMTP ready");
  sock.on("data", (chunk) => {
    buf += chunk.toString("latin1");
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (inData) {
        if (line === ".") {
          inData = false;
          const subject = (msg.data.match(/^Subject: (.*)$/im) ?? [])[1] ?? null;
          smtpMessages.push({ from: msg.from, to: msg.to, subject, size: msg.data.length });
          msg = { from: null, to: [], data: "" };
          say("250 2.0.0 queued");
        } else msg.data += (line.startsWith("..") ? line.slice(1) : line) + "\n";
        continue;
      }
      if (authStep) {
        authStep = authStep === 1 ? 2 : 0;
        say(authStep ? "334 UGFzc3dvcmQ6" : "235 2.7.0 Authentication successful");
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO") sock.write("250-mock-smtp\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n");
      else if (cmd === "HELO") say("250 mock-smtp");
      else if (cmd === "AUTH") {
        if (/LOGIN/i.test(line)) { authStep = 1; say("334 VXNlcm5hbWU6"); } else say("235 2.7.0 Authentication successful");
      } else if (cmd === "MAIL") { msg.from = (line.match(/<([^>]*)>/) ?? [])[1] ?? null; say("250 2.1.0 OK"); }
      else if (cmd === "RCPT") { msg.to.push((line.match(/<([^>]*)>/) ?? [])[1] ?? null); say("250 2.1.5 OK"); }
      else if (cmd === "DATA") { inData = true; say("354 End data with <CR><LF>.<CR><LF>"); }
      else if (cmd === "RSET") { msg = { from: null, to: [], data: "" }; say("250 OK"); }
      else if (cmd === "NOOP") say("250 OK");
      else if (cmd === "QUIT") { say("221 Bye"); sock.end(); }
      else say("502 5.5.2 Command not recognised");
    }
  });
  sock.on("error", () => {});
}).listen(SMTP_PORT, () => console.log(`Mock SMTP listening on localhost:${SMTP_PORT}`));
