/**
 * Phase 5 — Competitor intelligence end to end against TEST-ONLY mocks:
 *  - scripts/mock-seo.mjs (:3197): DataForSEO Labs / Backlinks / SERP (incl. Google Ads Transparency data) + a fake
 *    competitor website for the site scanner;
 *  - scripts/mock-meta.mjs (:3198): Meta Ad Library (ads_archive);
 *  - the app on :3101 (scripts/start-google-mock-instance.mjs) wired to both.
 * Run: npx tsx --conditions=react-server --test tests/competitors.test.ts
 * Everything happens in a temporary "ZZ …" company that is deleted at the end.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
// Tests run against the separate test database (TEST_DATABASE_URL), like the :3101 test instance — never the demo data.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const db = new PrismaClient();
const BASE = process.env.GOOGLE_TEST_BASE ?? "http://localhost:3101";
const SEO = "http://localhost:3197";
const META = "http://localhost:3198";
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

type Res = { status: number; json: any; text: string };
type Client = { cookie: string; call: (p: string, init?: { method?: string; body?: unknown; form?: FormData }) => Promise<Res> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    cookie,
    call: async (p, init = {}) => {
      const res = await fetch(`${BASE}${p}`, { method: init.method ?? (init.body || init.form ? "POST" : "GET"), headers: { cookie, origin: BASE, ...(init.body ? { "Content-Type": "application/json" } : {}) }, body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined) });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text };
    },
  };
}
const csv = (rows: string, name = "export.csv") => {
  const fd = new FormData();
  fd.append("file", new Blob([rows], { type: "text/csv" }), name);
  return fd;
};
const cron = (job: string) => fetch(`${BASE}/api/cron/run?job=${job}`, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).then((r) => r.json());

let admin: Client, leo: Client, mia: Client;
let companyId: string;
let websiteId: string;
const ids: Record<string, string> = {};

before(async () => {
  await Promise.all([fetch(`${SEO}/__reset`), fetch(`${META}/__reset`)]);
  [admin, leo, mia] = await Promise.all([login("admin@marketinghub.test"), login("leo@marketinghub.test"), login("mia@marketinghub.test")]);
  const c = await admin.call("/api/v1/companies", { body: { name: `ZZ Competitor Test ${Date.now()}` } });
  assert.equal(c.status, 200, c.text);
  companyId = c.json.id;
  const w = await admin.call(`/api/v1/companies/${companyId}/websites`, { body: { name: "Main site", url: "https://www.zzdental.example/" } });
  assert.equal(w.status, 200, w.text);
  websiteId = w.json.id;
  ids.leo = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  await admin.call(`/api/v1/companies/${companyId}/members`, { method: "PUT", body: { userIds: [ids.leo] } });
});

after(async () => {
  if (companyId) await db.company.delete({ where: { id: companyId } }).catch(() => {});
  await db.$disconnect();
});

test("Competitors: managers add and edit, members view only, domains normalised, other companies get 404", async () => {
  assert.equal((await leo.call("/api/v1/competitors", { body: { companyId, name: "Rival One", domain: "rival-one.example" } })).status, 403, "members can't add competitors");
  const r1 = await admin.call("/api/v1/competitors", { body: { companyId, name: "Rival One", domain: "https://www.Rival-One.example/some/page", facebookPageId: "777001", adCountries: "gb, de", googleAdvertiserId: "ar11223344556677889900" } });
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.domain, "rival-one.example");
  assert.deepEqual(r1.json.adCountries, ["GB", "DE"]);
  assert.equal(r1.json.googleAdvertiserId, "AR11223344556677889900");
  ids.one = r1.json.id;
  assert.equal((await admin.call("/api/v1/competitors", { body: { companyId, name: "Dup", domain: "rival-one.example" } })).status, 400, "no duplicates");
  assert.equal((await admin.call("/api/v1/competitors", { body: { companyId, name: "Self", domain: "zzdental.example" } })).status, 400, "own site isn't a competitor");
  assert.equal((await admin.call("/api/v1/competitors", { body: { companyId, name: "Bad", domain: "not a domain" } })).status, 400);
  assert.equal((await admin.call("/api/v1/competitors", { body: { companyId, name: "Bad", domain: "bad.example", facebookPageId: "my-page" } })).status, 400, "page id must be numeric");
  const r2 = await admin.call("/api/v1/competitors", { body: { companyId, name: "Rival Two", domain: "rival-two.example", websiteId } });
  assert.equal(r2.status, 200, r2.text);
  ids.two = r2.json.id;
  const list = await leo.call(`/api/v1/competitors?companyId=${companyId}`);
  assert.equal(list.json.length, 2);
  assert.equal((await leo.call(`/api/v1/competitors/${ids.one}`, { method: "PATCH", body: { name: "Renamed by member" } })).status, 403);
  assert.equal((await mia.call(`/api/v1/competitors/${ids.one}`)).status, 404, "other companies can't see it");
  assert.equal((await mia.call(`/api/v1/competitors?companyId=${companyId}`)).status, 404);
});

test("Domain research: provider overview, keywords and pages stored with provenance; members can't spend credits", async () => {
  const refresh = (c: Client, domain: string, parts: string[]) => c.call("/api/v1/competitor-research/refresh", { body: { companyId, domain, parts } });
  assert.equal((await refresh(leo, "rival-one.example", ["overview"])).status, 403);
  assert.equal((await refresh(admin, "unrelated.example", ["overview"])).status, 400, "only the company's own sites and competitors");
  for (const d of ["zzdental.example", "rival-one.example", "rival-two.example"]) {
    const r = await refresh(admin, d, ["overview", "keywords", "pages"]);
    assert.equal(r.status, 200, r.text);
  }
  const calls = await fetch(`${SEO}/__calls`).then((x) => x.json());
  assert.ok(calls.some((c: any) => c.path.endsWith("ranked_keywords/live") && c.body.order_by[0] === "ranked_serp_element.serp_item.etv,desc" && c.body.limit === 1000), "highest-traffic keywords first, max page size");
  const d = (await leo.call(`/api/v1/competitor-research/dashboard?companyId=${companyId}`)).json;
  const you = d.rows.find((r: any) => r.kind === "you");
  assert.equal(you.domain, "zzdental.example");
  assert.equal(you.snapshot.organicKeywords, 4);
  assert.equal(you.snapshot.organicTop10, 2, "pos_1 + pos_2_3 + pos_4_10");
  assert.equal(you.snapshot.referringDomains, 2);
  assert.equal(you.snapshot.domainRank, 312);
  assert.equal(you.snapshot.provider, "DataForSEO");
  assert.equal(you.snapshot.source, "API");
  const one = d.rows.find((r: any) => r.domain === "rival-one.example");
  assert.equal(one.snapshot.backlinks, 8 + 4990, "the provider's full total, not just the fetched page");
  assert.equal(one.keywords.count, 4);
  const kws = (await leo.call(`/api/v1/competitor-research/keywords?companyId=${companyId}&domain=rival-one.example`)).json;
  assert.equal(kws.items.find((k: any) => k.keyword === "invisalign cost").position, 4);
  assert.equal(kws.items[0].provider, "DataForSEO");
  const pages = (await leo.call(`/api/v1/competitor-research/pages?companyId=${companyId}&domain=rival-one.example`)).json;
  assert.equal(pages[0].url, "https://rival-one.example/");
  assert.equal(pages[0].top10, 3);
});

test("Keyword gap: missing / weak / strong / unique; gap keywords go to tracking with their provenance", async () => {
  const g = (await leo.call(`/api/v1/competitor-research/gap?companyId=${companyId}&ours=zzdental.example&competitors=rival-one.example,rival-two.example`)).json;
  assert.deepEqual(g.counts, { missing: 2, weak: 2, strong: 1, shared: 0, unique: 1 });
  const row = (k: string) => g.rows.find((r: any) => r.keyword === k);
  assert.equal(row("invisalign cost").type, "missing");
  assert.equal(row("invisalign cost").best, 4);
  assert.equal(row("invisalign cost").bestDomain, "rival-one.example");
  assert.equal(row("dentist london").type, "weak");
  assert.equal(row("teeth whitening").type, "strong");
  assert.equal(row("zz dental clinic").type, "unique");
  assert.deepEqual(row("dental implants").positions, { "rival-one.example": null, "rival-two.example": 3 });
  const missing = (await leo.call(`/api/v1/competitor-research/gap?companyId=${companyId}&ours=zzdental.example&competitors=rival-one.example,rival-two.example&type=missing`)).json;
  assert.ok(missing.rows.every((r: any) => r.type === "missing") && missing.rows.length === 2);
  const t = await leo.call("/api/v1/competitor-research/track", { body: { companyId, websiteId, keywords: ["invisalign cost", "emergency dentist"] } });
  assert.equal(t.status, 200, t.text);
  assert.equal(t.json.created, 2);
  assert.equal((await leo.call("/api/v1/competitor-research/track", { body: { companyId, websiteId, keywords: ["invisalign cost"] } })).json.created, 0, "no duplicates");
  const k = await db.keyword.findFirst({ where: { companyId, keyword: "invisalign cost" } });
  assert.equal(k!.searchVolume, 2900);
  assert.equal(k!.source, "API");
  assert.equal(k!.metricsProvider, "DataForSEO");
  ids.kw = k!.id;
  const again = (await leo.call(`/api/v1/competitor-research/gap?companyId=${companyId}&ours=zzdental.example&competitors=rival-one.example`)).json;
  assert.equal(again.rows.find((r: any) => r.keyword === "invisalign cost").tracked, true);
});

test("Ranking analysis: competitors' positions are captured from the same SERP as our rank check", async () => {
  const r = await admin.call("/api/v1/seo/keywords/bulk/check-ranks", { body: { ids: [ids.kw] } });
  assert.equal(r.status, 200, r.text);
  const ranks = await db.competitorRank.findMany({ where: { keywordId: ids.kw } });
  assert.equal(ranks.find((x) => x.competitorId === ids.one)!.position, 4);
  assert.equal(ranks.find((x) => x.competitorId === ids.two)!.position, 6);
  const d = (await leo.call(`/api/v1/competitor-research/dashboard?companyId=${companyId}`)).json;
  assert.equal(d.rankings.checked, 1);
  const one = d.rankings.summary.find((s: any) => s.id === ids.one);
  assert.deepEqual([one.top10, one.aheadOfYou], [1, 1]);
  assert.equal(d.rankings.summary[0].ranked, 0, "we don't rank for it");
});

test("Website & content scan: sitemap cadence, sampled pages, robots.txt respected, no estimates", async () => {
  const site = await admin.call("/api/v1/competitors", { body: { companyId, name: "Local Rival", domain: "localhost:3197" } });
  assert.equal(site.status, 200, site.text);
  ids.site = site.json.id;
  const s = await leo.call("/api/v1/competitor-research/scan", { body: { companyId, domain: "localhost:3197" } });
  assert.equal(s.status, 200, s.text);
  assert.equal((await leo.call("/api/v1/competitor-research/scan", { body: { companyId, domain: "localhost:3197" } })).status, 400, "one scan at a time per site");
  let scan: any;
  for (let i = 0; i < 40; i++) {
    scan = (await leo.call(`/api/v1/competitor-research/scan?companyId=${companyId}&domain=localhost:3197`)).json;
    if (scan.status !== "RUNNING") break;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.equal(scan.status, "COMPLETED", scan.error);
  const d = scan.data;
  assert.equal(d.sitemap.urls, 13);
  assert.equal(d.content.urls, 8, "blog URLs");
  assert.ok(d.content.perMonth.reduce((a: number, m: any) => a + m.count, 0) >= 7, "content dated within 12 months");
  assert.equal(d.homepage.title, "Rival Smile Clinic | Dentist in London");
  assert.ok(d.schemaTypes.some((x: any) => x.type === "BlogPosting"));
  assert.ok(d.themes.some((t: any) => /whitening|implants/.test(t.term)));
  assert.ok(!d.pages.some((p: any) => p.url.includes("/private")), "robots.txt Disallow respected");
  assert.ok(d.sections.some((x: any) => x.path === "/blog" && x.pages === 8));
  assert.equal((await mia.call(`/api/v1/competitor-research/scan?companyId=${companyId}&domain=localhost:3197`)).status, 404);
});

test("Backlink checker: provider totals vs fetched set, follow/new/lost, filters, link gap and outreach prospects", async () => {
  assert.equal((await leo.call("/api/v1/backlink-checks", { body: { companyId, target: "rival-one.example" } })).status, 403, "checks use credits → managers");
  const c1 = await admin.call("/api/v1/backlink-checks", { body: { companyId, target: "https://www.rival-one.example" } });
  assert.equal(c1.status, 200, c1.text);
  const one = (await leo.call(`/api/v1/backlink-checks/${c1.json.id}`)).json;
  assert.equal(one.check.target, "rival-one.example", "a bare homepage URL checks the whole domain");
  assert.equal(one.check.summary.backlinks, 4998);
  assert.equal(one.check.truncated, true, "provider has more links than were fetched");
  assert.deepEqual([one.breakdown.fetched, one.breakdown.dofollow, one.breakdown.nofollow, one.breakdown.lost], [8, 6, 2, 1]);
  assert.ok(one.links.every((l: any) => !l.domainFrom.startsWith("www.")));
  assert.equal((await leo.call(`/api/v1/backlink-checks/${c1.json.id}?follow=nofollow`)).json.total, 2);
  assert.equal((await leo.call(`/api/v1/backlink-checks/${c1.json.id}?domain=c-directory.example`)).json.total, 5);
  const anchors = one.check.anchors.map((a: any) => a.anchor);
  assert.ok(anchors.includes("best dentist"));
  assert.equal((await mia.call(`/api/v1/backlink-checks/${c1.json.id}`)).status, 404);
  const url = await admin.call("/api/v1/backlink-checks", { body: { companyId, target: "https://rival-two.example/services?x=1#top" } });
  assert.equal((await admin.call(`/api/v1/backlink-checks/${url.json.id}`)).json.check.targetType, "url");

  const gap0 = await leo.call(`/api/v1/backlink-checks/gap?companyId=${companyId}&ours=zzdental.example&competitors=rival-one.example,rival-two.example`);
  assert.equal(gap0.status, 400, "needs our own check first");
  await admin.call("/api/v1/backlink-checks", { body: { companyId, target: "zzdental.example" } });
  await admin.call("/api/v1/backlink-checks", { body: { companyId, target: "rival-two.example" } });
  const gap = (await leo.call(`/api/v1/backlink-checks/gap?companyId=${companyId}&ours=zzdental.example&competitors=rival-one.example,rival-two.example`)).json;
  assert.deepEqual(gap.rows.map((r: any) => r.domain), ["c-directory.example", "e-magazine.example"], "a-news links to us; d-forum's link is lost");
  assert.deepEqual(gap.rows[0].linksTo.sort(), ["rival-one.example", "rival-two.example"]);
  const p = await leo.call("/api/v1/backlink-checks/prospects", { body: { companyId, websiteId, domains: ["c-directory.example"] } });
  assert.equal(p.json.created, 1);
  const b = await db.backlink.findFirst({ where: { companyId, refDomain: "c-directory.example" } });
  assert.equal(b!.status, "PROSPECT_IDENTIFIED");
  assert.equal(b!.destinationUrl, "https://www.zzdental.example/");
  const gap2 = (await leo.call(`/api/v1/backlink-checks/gap?companyId=${companyId}&ours=zzdental.example&competitors=rival-one.example,rival-two.example`)).json;
  assert.equal(gap2.rows[0].alreadyProspect, true);

  // Export import (no API) — labelled with the tool, MANUAL; repeated rows de-duplicated.
  const body = "Referring page URL,Target URL,Anchor,Nofollow,Domain rating,First seen\nhttps://blog.example/a,https://rival-two.example/,dentist,false,55,2026-01-02\nhttps://blog.example/a,https://rival-two.example/,dentist,false,55,2026-01-02\nhttps://forum.example/t,https://rival-two.example/x,,true,20,\nnot-a-url,https://rival-two.example/,x,false,1,\n";
  const imp = await leo.call(`/api/v1/backlink-checks/import?companyId=${companyId}&target=rival-two.example&tool=Ahrefs`, { form: csv(body) });
  assert.equal(imp.status, 200, imp.text);
  assert.deepEqual([imp.json.valid, imp.json.failed], [2, 1]);
  assert.equal(imp.json.errors[0].row, 5, "real spreadsheet row number");
  const manual = await db.backlinkCheck.findFirst({ where: { companyId, provider: "Ahrefs (manual)" }, include: { links: true } });
  assert.equal(manual!.source, "MANUAL");
  assert.deepEqual(manual!.links.map((l) => l.dofollow).sort(), [false, true]);
  assert.equal((await mia.call(`/api/v1/backlink-checks/import?companyId=${companyId}&target=x.example&tool=Ahrefs`, { form: csv(body) })).status, 404, "authorised before parsing");
});

test("Competitor ads: Meta Ad Library + Transparency Center, no tokens stored, spend only when Meta publishes it, themes survive re-sync", async () => {
  assert.equal((await leo.call(`/api/v1/competitors/${ids.one}/sync-ads`, { method: "POST" })).status, 403);
  const s = await admin.call(`/api/v1/competitors/${ids.one}/sync-ads`, { method: "POST" });
  assert.equal(s.status, 200, s.text);
  assert.deepEqual([s.json.meta.found, s.json.meta.new, s.json.google.found], [4, 4, 2], "paged Ad Library results + Transparency ads");
  const ads = await db.competitorAd.findMany({ where: { competitorId: ids.one } });
  assert.ok(!JSON.stringify(ads).includes("adlib-token") && !JSON.stringify(ads).includes("access_token"), "the tokenised ad_snapshot_url is never stored");
  const ad = (x: string) => ads.find((a) => a.externalId === x)!;
  assert.equal(ad("900001").libraryUrl, "https://www.facebook.com/ads/library/?id=900001");
  assert.equal(ad("900001").isActive, true);
  assert.equal(ad("900001").bodies.length, 1, "identical variations collapsed");
  assert.equal(ad("900001").euReach, 15400);
  assert.equal(ad("900001").spendLower, null, "commercial ad: spend not public → stays empty");
  assert.deepEqual([ad("900004").spendLower, ad("900004").spendUpper, ad("900004").currency], [100, 199, "GBP"], "political ad: Meta's published range");
  assert.equal(ad("900003").isActive, false);
  assert.deepEqual(ad("900002").titles, ["Implants with 0% financing"], "unrendered template placeholders dropped");
  assert.equal(ad("CR001").isActive, true);
  assert.equal(ad("CR002").isActive, false);
  assert.equal(ad("CR002").previewUrl, "https://tpc.googlesyndication.com/archive/simgad/2", "preview_image as array or object");
  assert.equal(ad("CR001").platform, "GOOGLE");

  assert.equal((await leo.call(`/api/v1/competitor-ads/${ad("900001").id}`, { method: "PATCH", body: { themes: "Financing, free offer, financing" } })).status, 200);
  assert.equal((await leo.call(`/api/v1/competitor-ads/${ad("900001").id}`, { method: "PATCH", body: { title: "edited" } })).status, 400, "synced content is read-only");
  assert.equal((await leo.call(`/api/v1/competitor-ads/${ad("900001").id}`, { method: "DELETE" })).status, 400, "synced ads are kept");
  const s2 = await admin.call(`/api/v1/competitors/${ids.one}/sync-ads`, { method: "POST" });
  assert.equal(s2.json.meta.new, 0);
  assert.deepEqual((await db.competitorAd.findUnique({ where: { id: ad("900001").id } }))!.themes, ["financing", "free offer"], "team themes survive re-sync");

  const m = await leo.call(`/api/v1/competitors/${ids.two}/ads`, { body: { platform: "GOOGLE", title: "Invisalign from £2,500", landingUrl: "https://rival-two.example/invisalign", startedAt: "2026-11-01", themes: "price" } });
  assert.equal(m.status, 200, m.text);
  assert.equal((await mia.call(`/api/v1/competitors/${ids.two}/ads`, { body: { platform: "GOOGLE", title: "x" } })).status, 404);
  const list = (await leo.call(`/api/v1/competitor-ads?companyId=${companyId}&q=financing`)).json;
  assert.ok(list.total >= 2, "substring search over ad copy");
  const ins = (await leo.call(`/api/v1/competitor-ads?companyId=${companyId}&insights=1`)).json;
  assert.ok(ins.copyTerms.some((t: any) => t.term === "financing"));
  assert.ok(ins.themes.some((t: any) => t.key === "price"));
  assert.equal((await leo.call(`/api/v1/competitor-ads/${m.json.id}`, { method: "DELETE" })).status, 200, "the recorder can delete a manual ad");

  // Daily job: a newly seen ad notifies the company manager (the first sync is the baseline).
  const priya = (await admin.call("/api/v1/users?q=Priya")).json.items[0].id;
  await db.company.update({ where: { id: companyId }, data: { managerId: priya } });
  await db.competitorAd.deleteMany({ where: { competitorId: ids.one, externalId: "900002" } });
  await db.competitor.updateMany({ where: { companyId }, data: { adsSyncedAt: new Date(Date.now() - 25 * 3600e3) } });
  const job = await cron("competitorSync");
  assert.ok(job.competitorSync.ads.newAds >= 1, JSON.stringify(job));
  assert.ok(await db.notification.findFirst({ where: { userId: priya, companyId, type: "COMPETITOR_ALERT", title: { contains: "Rival One" } } }));
  await db.company.update({ where: { id: companyId }, data: { managerId: null } });
});

test("Manual research: metrics from other tools and keyword exports are labelled as manual", async () => {
  const snap = await leo.call("/api/v1/competitor-research/snapshot", { body: { companyId, domain: "rival-two.example", provider: "Ahrefs", referringDomains: 55, domainRank: 41, rankScale: "DR (Ahrefs)", organicTraffic: 1200 } });
  assert.equal(snap.status, 200, snap.text);
  assert.equal((await leo.call("/api/v1/competitor-research/snapshot", { body: { companyId, domain: "rival-two.example", provider: "Ahrefs", date: "2999-01-01" } })).status, 400);
  const d = (await leo.call(`/api/v1/competitor-research/dashboard?companyId=${companyId}`)).json;
  const two = d.rows.find((r: any) => r.domain === "rival-two.example");
  assert.deepEqual([two.snapshot.provider, two.snapshot.source, two.snapshot.domainRank], ["Ahrefs (manual) + DataForSEO", "MANUAL", 41], "newest entry wins for its fields; both sources are named; manual makes it MANUAL");
  assert.ok(two.snapshot.organicKeywords != null, "a newer partial manual entry doesn't hide the API's keyword count");
  const body = "Keyword,Position,Search Volume,URL,Traffic,CPC,Keyword Difficulty\nclear aligners,3,1900,https://rival-two.example/aligners,120,2.5,40\nclear aligners,4,1900,,,,\ninvisalign cost,x,2900,,,,\n";
  const dry = (await leo.call(`/api/v1/competitor-research/import-keywords?companyId=${companyId}&domain=rival-two.example&tool=Semrush`, { form: (() => { const f = csv(body); f.append("dryRun", "1"); return f; })() })).json;
  assert.deepEqual([dry.valid, dry.failed], [1, 2]);
  assert.deepEqual(dry.errors.map((e: any) => e.row), [3, 4]);
  await leo.call(`/api/v1/competitor-research/import-keywords?companyId=${companyId}&domain=rival-two.example&tool=Semrush`, { form: csv(body) });
  const kws = (await leo.call(`/api/v1/competitor-research/keywords?companyId=${companyId}&domain=rival-two.example`)).json;
  assert.equal(kws.total, 1, "an import replaces the domain's keyword list");
  assert.deepEqual([kws.items[0].provider, kws.items[0].source], ["Semrush (manual)", "MANUAL"]);
  assert.equal((await mia.call(`/api/v1/competitor-research/import-keywords?companyId=${companyId}&domain=rival-two.example&tool=Semrush`, { form: csv(body) })).status, 404);
  assert.equal((await leo.call(`/api/v1/competitor-research/import-keywords?companyId=${companyId}&domain=other.example&tool=Semrush`, { form: csv(body) })).status, 400);
});

test("Deleting a competitor removes its ads and rank history but keeps domain research", async () => {
  assert.equal((await leo.call(`/api/v1/competitors/${ids.one}`, { method: "DELETE" })).status, 403);
  assert.equal((await admin.call(`/api/v1/competitors/${ids.one}`, { method: "DELETE" })).status, 200);
  assert.equal(await db.competitorAd.count({ where: { competitorId: ids.one } }), 0);
  assert.equal(await db.competitorRank.count({ where: { competitorId: ids.one } }), 0);
  assert.ok((await db.domainSnapshot.count({ where: { companyId, domain: "rival-one.example" } })) > 0);
});
