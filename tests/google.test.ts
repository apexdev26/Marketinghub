/**
 * Phase 3 — Google integrations, end to end against the TEST-ONLY mock Google APIs.
 * Needs: mock server on :3199 (`google-mock`) and the app instance wired to it on :3101 (`marketinghub-google-mock`).
 * Run:   npx tsx --conditions=react-server --test tests/google.test.ts
 * Everything happens in a temporary company that is deleted at the end.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { encrypt } from "../lib/crypto";

// load .env for DATABASE_URL / ENCRYPTION_KEY (used for direct DB setup/cleanup; read lazily by Prisma/crypto)
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
// Tests run against the separate test database (TEST_DATABASE_URL), like the :3101 test instance — never the demo data.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const db = new PrismaClient();

const BASE = process.env.GOOGLE_TEST_BASE ?? "http://localhost:3101";
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

type Client = { cookie: string; call: (p: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<{ status: number; json: any; text: string; headers: Headers }> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    cookie,
    call: async (p, init = {}) => {
      const res = await fetch(`${BASE}${p}`, { method: init.method ?? (init.body ? "POST" : "GET"), redirect: "manual", headers: { cookie, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers }, body: init.body ? JSON.stringify(init.body) : undefined });
      const text = await res.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch {}
      return { status: res.status, json, text, headers: res.headers };
    },
  };
}

let admin: Client, leo: Client, mia: Client;
let companyId: string;
const ids: Record<string, string> = {};

before(async () => {
  await fetch("http://localhost:3199/__reset"); // the long-running mock keeps replies between runs
  [admin, leo, mia] = await Promise.all([login("admin@marketinghub.test"), login("leo@marketinghub.test"), login("mia@marketinghub.test")]);
  const c = await admin.call("/api/v1/companies", { body: { name: `ZZ Google Test ${Date.now()}` } });
  assert.equal(c.status, 200, c.text);
  companyId = c.json.id;
  const leoId = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  await admin.call(`/api/v1/companies/${companyId}/members`, { method: "PUT", body: { userIds: [leoId] } });
});

after(async () => {
  if (companyId) await db.company.delete({ where: { id: companyId } }).catch(() => {}); // cascades all test data
  await db.$disconnect();
});

async function oauth(products: string) {
  const start = await admin.call(`/api/v1/oauth/google/start?companyId=${companyId}&products=${products}`);
  assert.equal(start.status, 307, start.text);
  const consent = start.headers.get("location")!;
  const stateCookie = start.headers.get("set-cookie")!.split(";")[0];
  const u = new URL(consent);
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("access_type"), "offline");
  const g = await fetch(consent, { redirect: "manual" }); // the mock "consents" immediately
  return { callback: g.headers.get("location")!, stateCookie };
}

test("OAuth: state is required and tamper-proof", async () => {
  const { callback } = await oauth("ga4");
  const noCookie = await admin.call(callback.replace(BASE, ""));
  assert.match(new URL(noCookie.headers.get("location") ?? "http://x").searchParams.get("error") ?? "", /expired or was already used/);
  const { callback: cb2, stateCookie } = await oauth("ga4");
  const forged = cb2.replace(/state=[^&]+/, "state=forged");
  const bad = await admin.call(forged.replace(BASE, ""), { headers: { cookie: `${admin.cookie}; ${stateCookie}` } });
  assert.match(decodeURIComponent(bad.headers.get("location") ?? ""), /error=/);
  assert.equal((await leo.call(`/api/v1/oauth/google/start?companyId=${companyId}&products=ga4`)).status, 403, "only super admins connect");
});

test("OAuth: full PKCE flow stores encrypted tokens for each granted product", async () => {
  const { callback, stateCookie } = await oauth("ga4,gsc,gbp");
  const done = await admin.call(callback.replace(BASE, ""), { headers: { cookie: `${admin.cookie}; ${stateCookie}` } });
  const loc = decodeURIComponent(done.headers.get("location") ?? "");
  assert.match(loc, /connected=ga4,gsc,gbp/, loc);
  const g = (await admin.call(`/api/v1/google/companies/${companyId}`)).json;
  assert.equal(g.integrations.length, 3);
  assert.ok(g.integrations.every((i: any) => i.status === "CONNECTED" && i.externalAccount === "marketing@client.example"));
  assert.ok(!JSON.stringify(g).includes("mock-rt"), "refresh token never returned");
  for (const i of g.integrations) ids[i.product] = i.id;
  const stored = await db.apiCredential.findFirst({ where: { integrationId: ids.ga4, key: "refreshToken" } });
  assert.ok(stored && !stored.encrypted.includes("mock-rt"), "stored encrypted");
});

test("GA4: discover → link → sync → report with exact users and keyEvents fallback", async () => {
  const props = (await admin.call(`/api/v1/google/connections/${ids.ga4}/discover`)).json;
  assert.equal(props.length, 2);
  const link = await admin.call(`/api/v1/google/connections/${ids.ga4}/link`, { body: { externalId: "111" } });
  assert.equal(link.status, 200, link.text);
  ids.ga4acc = link.json.id;
  const s = await admin.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/sync`, { method: "POST" });
  assert.equal(s.status, 200, s.text);
  assert.ok(s.json.rows > 100);
  const r = (await admin.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/report?range=28d`)).json;
  assert.equal(r.source, "API");
  assert.ok(r.totals.sessions > 0 && r.prev.sessions > 0);
  assert.equal(r.usersExact, true);
  assert.equal(r.channels.length, 5);
  assert.ok(r.totals.engagementRate > 0.5 && r.totals.engagementRate < 0.7);
  // property 222 rejects keyEvents → legacy "conversions" fallback
  const l2 = await admin.call(`/api/v1/google/connections/${ids.ga4}/link`, { body: { externalId: "222" } });
  const s2 = await admin.call(`/api/v1/google/sources/ga4/${l2.json.id}/sync`, { method: "POST" });
  assert.equal(s2.status, 200, s2.text);
});

test("Search Console: sync, weighted metrics and opportunity detection", async () => {
  const sites = (await admin.call(`/api/v1/google/connections/${ids.gsc}/discover`)).json;
  assert.equal(sites.length, 2, "unverified sites are excluded");
  const link = await admin.call(`/api/v1/google/connections/${ids.gsc}/link`, { body: { externalId: "sc-domain:mockdental.example" } });
  ids.gscacc = link.json.id;
  const s = await admin.call(`/api/v1/google/sources/gsc/${ids.gscacc}/sync`, { method: "POST" });
  assert.equal(s.status, 200, s.text);
  const r = (await admin.call(`/api/v1/google/sources/gsc/${ids.gscacc}/report?range=28d`)).json;
  assert.ok(r.totals.clicks > 0 && r.totals.position > 0);
  const keys = (list: any[]) => list.map((x) => x.key);
  assert.ok(keys(r.opportunities.gainingKeywords).includes("dentist near me"));
  assert.ok(keys(r.opportunities.losingKeywords).includes("emergency dentist"));
  assert.ok(keys(r.opportunities.pagesLosingClicks).includes("https://mockdental.example/blog/teeth-whitening-guide"));
  assert.ok(keys(r.opportunities.strikingDistance).includes("best dentist south london"));
  assert.ok(r.appearance.length > 0);
  const insp = await admin.call(`/api/v1/google/sources/gsc/${ids.gscacc}/inspect`, { body: { url: "https://mockdental.example/" } });
  assert.equal(insp.json.indexStatusResult.verdict, "PASS");
  // opportunity → task with origin recorded
  const task = await admin.call("/api/v1/tasks", { body: { companyId, title: "Fix CTR", sourceType: "gsc_opportunity", sourceId: `${ids.gscacc}:page:x` } });
  assert.equal(task.status, 200, task.text);
  assert.equal(task.json.sourceType, "gsc_opportunity");
});

test("Business Profile: sync, review approval workflow, publish to Google, description update", async () => {
  const locs = (await admin.call(`/api/v1/google/connections/${ids.gbp}/discover`)).json;
  assert.equal(locs[0].externalId, "accounts/900/locations/77");
  const link = await admin.call(`/api/v1/google/connections/${ids.gbp}/link`, { body: { externalId: locs[0].externalId } });
  ids.gbpacc = link.json.id;
  const s = await admin.call(`/api/v1/google/sources/gbp/${ids.gbpacc}/sync`, { method: "POST" });
  assert.equal(s.json.reviews, 7, s.text);
  const list = (await leo.call(`/api/v1/google/reviews?profileId=${ids.gbpacc}&pageSize=50`)).json.items;
  assert.equal(list.length, 7);
  assert.equal(list.find((x: any) => x.externalId === "rev-4").content, "Great staff!", "Google translation stripped");
  const negative = list.find((x: any) => x.rating === 1);
  // member drafts & submits; cannot approve
  const sub = await leo.call(`/api/v1/google/reviews/${negative.id}/submit`, { body: { body: "We're sorry — please call us so we can help." } });
  assert.equal(sub.status, 200, sub.text);
  assert.equal(sub.json.status, "PENDING_APPROVAL");
  assert.equal((await leo.call(`/api/v1/google/reviews/${sub.json.id}/approve`, { body: {} })).status, 403);
  // other company's member can't see it
  assert.equal((await mia.call(`/api/v1/google/reviews?profileId=${ids.gbpacc}`)).json.total, 0);
  const ok = await admin.call(`/api/v1/google/reviews/${sub.json.id}/approve`, { body: {} });
  assert.equal(ok.json.status, "PUBLISHED", ok.text);
  const after = (await admin.call(`/api/v1/google/reviews?profileId=${ids.gbpacc}&rating=1`)).json.items[0];
  assert.match(after.replyText, /please call us/);
  const dash = await admin.call(`/api/v1/google/sources/gbp/${ids.gbpacc}`, { method: "PATCH", body: { description: "Updated by test" } });
  assert.equal(dash.status, 200, dash.text);
  assert.equal((await db.businessProfile.findUnique({ where: { id: ids.gbpacc } }))!.description, "Updated by test");
  assert.equal((await admin.call(`/api/v1/google/sources/gbp/${ids.gbpacc}`, { method: "PATCH", body: { name: "Hack" } })).status, 400, "connected profiles: only description is editable");
});

test("Tokens: expired access token is refreshed; revoked refresh token marks the connection EXPIRED", async () => {
  await db.integration.update({ where: { id: ids.ga4 }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
  await db.apiCredential.update({ where: { integrationId_key: { integrationId: ids.ga4, key: "accessToken" } }, data: { encrypted: encrypt("stale") } });
  const s = await admin.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/sync`, { method: "POST" });
  assert.equal(s.status, 200, `refresh failed: ${s.text}`);
  await db.integration.update({ where: { id: ids.ga4 }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
  await db.apiCredential.update({ where: { integrationId_key: { integrationId: ids.ga4, key: "refreshToken" } }, data: { encrypted: encrypt("revoked") } });
  const f = await admin.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/sync`, { method: "POST" });
  assert.ok(f.status >= 400);
  assert.equal((await db.integration.findUnique({ where: { id: ids.ga4 } }))!.status, "EXPIRED");
});

test("Scoping: other companies' members can't read reports or act on sources", async () => {
  assert.equal((await mia.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/report`)).status, 404);
  assert.equal((await mia.call(`/api/v1/google/companies/${companyId}`)).status, 404);
  assert.equal((await leo.call(`/api/v1/google/sources/gsc/${ids.gscacc}/sync`, { method: "POST" })).status, 403);
  assert.equal((await leo.call(`/api/v1/google/connections/${ids.gsc}/discover`)).status, 403);
});

test("Manual fallback: manual GSC source with CSV import is labelled MANUAL", async () => {
  const src = await admin.call("/api/v1/google/sources/gsc", { body: { companyId, name: "https://manual.example/" } });
  assert.equal(src.status, 200, src.text);
  const d = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const csv = `Date,Clicks,Impressions,CTR,Position\n${d},10,200,5%,4.2\n${d},x,1,,\n`;
  const fd = new FormData();
  fd.append("file", new File([csv], "gsc.csv", { type: "text/csv" }));
  const imp = await fetch(`${BASE}/api/v1/google/sources/gsc/${src.json.id}/import`, { method: "POST", headers: { cookie: admin.cookie }, body: fd });
  const j = await imp.json();
  assert.equal(j.valid, 1, JSON.stringify(j));
  assert.equal(j.failed, 1);
  const r = (await admin.call(`/api/v1/google/sources/gsc/${src.json.id}/report?range=7d`)).json;
  assert.equal(r.source, "MANUAL");
  assert.equal(r.totals.clicks, 10);
  assert.equal((await admin.call(`/api/v1/google/sources/gsc/${src.json.id}/sync`, { method: "POST" })).status, 400);
});

// ── Regression tests from the Phase 3 review ──

test("review3: comparisons only when both periods are synced; GA4 engagement uses activeUsers", async () => {
  const r28 = (await admin.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/report?range=28d`)).json;
  assert.equal(r28.comparable, true);
  assert.ok(r28.prev && r28.prev.sessions > 0);
  const avg = r28.totals.engagementSec / r28.totals.activeUsers;
  assert.ok(Math.abs(r28.totals.avgEngagementSec - avg) < 0.01, "avg engagement = engagement / activeUsers");
  assert.ok(r28.totals.activeUsers < r28.totals.users, "uses activeUsers, not totalUsers");
  const r90 = (await admin.call(`/api/v1/google/sources/ga4/${ids.ga4acc}/report?range=90d`)).json;
  assert.equal(r90.comparable, false, "90-day range has no synced previous period");
  assert.equal(r90.prev, null);
  assert.equal(r90.coverage.partial, false, "the 90-day backfill fully covers 'Last 90 days'");
  const g90 = (await admin.call(`/api/v1/google/sources/gsc/${ids.gscacc}/report?range=90d`)).json;
  assert.equal(g90.comparable, false);
  assert.equal(g90.opportunities.pagesGainingImpressions.length, 0, "no period-over-period opportunities without history");
  const g7 = (await admin.call(`/api/v1/google/sources/gsc/${ids.gscacc}/report?range=7d`)).json;
  assert.equal(g7.range.end.slice(0, 10), g7.coverage.to.slice(0, 10), "GSC ranges end on the latest day with data");
});

test("review3: reply text is frozen while awaiting approval; members can't take over or self-publish", async () => {
  const miaId = (await admin.call("/api/v1/users?q=Mia")).json.items[0].id;
  const leoId = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  await admin.call(`/api/v1/companies/${companyId}/members`, { method: "PUT", body: { userIds: [leoId, miaId] } });
  const list = (await leo.call(`/api/v1/google/reviews?profileId=${ids.gbpacc}&pageSize=50`)).json.items;
  const target = list.find((x: any) => !x.replyText && x.rating === 3);
  assert.equal((await leo.call(`/api/v1/google/reviews/${target.id}/assign`, { body: { assigneeId: leoId } })).status, 200);
  const sub = await leo.call(`/api/v1/google/reviews/${target.id}/submit`, { body: { body: "Thanks for the feedback A" } });
  assert.equal(sub.status, 200, sub.text);
  assert.equal((await leo.call(`/api/v1/google/reviews/${target.id}/submit`, { body: { body: "Swapped text B" } })).status, 400, "pending reply is frozen");
  assert.equal((await mia.call(`/api/v1/google/reviews/${target.id}/assign`, { body: { assigneeId: miaId } })).status, 403, "can't take a colleague's review");
  assert.equal((await mia.call(`/api/v1/google/reviews/${target.id}/draft`, { body: { body: "mine now" } })).status, 403);
  const ok = await admin.call(`/api/v1/google/reviews/${sub.json.id}/approve`, { body: {} });
  assert.equal(ok.json.status, "PUBLISHED");
  const after = (await admin.call(`/api/v1/google/reviews?profileId=${ids.gbpacc}&pageSize=50`)).json.items.find((x: any) => x.id === target.id);
  assert.equal(after.replyText, "Thanks for the feedback A", "exactly the reviewed text is published");
  // manual profile: members can't record a reply as already live
  const mp = await admin.call("/api/v1/google/sources/gbp", { body: { companyId, name: "ZZ Manual Shop" } });
  const fake = await mia.call(`/api/v1/google/sources/gbp/${mp.json.id}/reviews`, { body: { rating: 5, reviewedAt: "2026-11-01", replyText: "Thanks!" } });
  assert.equal(fake.status, 403);
  assert.equal((await mia.call(`/api/v1/google/sources/gbp/${mp.json.id}/reviews`, { body: { rating: 5, reviewedAt: "2026-11-01" } })).status, 200);
});

test("review3: manual imports — API sources refuse CSVs (before parsing), inferred breakdowns, duplicates, query-only totals", async () => {
  const garbage = new FormData();
  garbage.append("file", new File([new Uint8Array([1, 2, 3, 4])], "x.xlsx"));
  const r1 = await fetch(`${BASE}/api/v1/google/sources/ga4/${ids.ga4acc}/import`, { method: "POST", headers: { cookie: admin.cookie }, body: garbage });
  assert.equal(r1.status, 400);
  assert.match((await r1.json()).error, /Only manual sources/);
  const r2 = await fetch(`${BASE}/api/v1/google/sources/ga4/doesnotexist/import`, { method: "POST", headers: { cookie: mia.cookie }, body: garbage });
  assert.equal(r2.status, 404, "access is checked before the upload is parsed");
  const ga = (await admin.call("/api/v1/google/sources/ga4", { body: { companyId, name: "ZZ manual GA" } })).json;
  const d = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  const up = async (kind: string, id: string, csv: string) => {
    const fd = new FormData();
    fd.append("file", new File([csv], "m.csv", { type: "text/csv" }));
    return (await fetch(`${BASE}/api/v1/google/sources/${kind}/${id}/import`, { method: "POST", headers: { cookie: admin.cookie }, body: fd })).json();
  };
  const g = await up("ga4", ga.id, `Date,Channel,Sessions\n${d},Organic Search,50\n${d},Direct,30\n${d},Referral,7\n${d},Direct,99\n`);
  assert.equal(g.valid, 3, JSON.stringify(g));
  assert.match(g.errors[0].message, /Duplicate/);
  const gr = (await admin.call(`/api/v1/google/sources/ga4/${ga.id}/report?range=7d`)).json;
  assert.deepEqual(gr.channels.map((c: any) => c.sessions).sort((a: number, b: number) => b - a), [50, 30, 7]);
  const sc = (await admin.call("/api/v1/google/sources/gsc", { body: { companyId, name: "https://zz-manual.example/" } })).json;
  const s = await up("gsc", sc.id, `Date,Query,Clicks,Impressions,Position\n${d},a,5,100,3\n${d},b,2,50,8\n`);
  assert.equal(s.valid, 2);
  const sr = (await admin.call(`/api/v1/google/sources/gsc/${sc.id}/report?range=7d`)).json;
  assert.equal(sr.hasData, true);
  assert.equal(sr.totalsFromQueries, true);
  assert.equal(sr.totals.clicks, 7);
});

test("review3: disconnect is Google-only and doesn't revoke a grant other products still use", async () => {
  const pagespeed = await admin.call("/api/v1/integrations", { body: { provider: "pagespeed", values: { apiKey: "zz-test-key-123456" } } });
  assert.equal((await admin.call(`/api/v1/google/connections/${pagespeed.json.id}/disconnect`, { method: "POST" })).status, 404);
  await admin.call(`/api/v1/integrations/${pagespeed.json.id}`, { method: "DELETE" });
  const d = await admin.call(`/api/v1/google/connections/${ids.gsc}/disconnect`, { method: "POST" });
  assert.equal(d.status, 200, d.text);
  // Business Profile shares the same Google grant — it must keep working (token not revoked)
  await db.integration.update({ where: { id: ids.gbp }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
  const s = await admin.call(`/api/v1/google/sources/gbp/${ids.gbpacc}/sync`, { method: "POST" });
  assert.equal(s.status, 200, `GBP broke after disconnecting GSC: ${s.text}`);
  const cb = await admin.call(`/api/v1/oauth/google/callback?error=${encodeURIComponent("<b>Call 555-SCAM</b>")}&state=x`);
  assert.ok(!decodeURIComponent(cb.headers.get("location") ?? "").includes("SCAM"), "attacker text not reflected");
});

test("Disconnect keeps history, labelled as disconnected API data", async () => {
  const acc = await db.searchConsoleAccount.findUnique({ where: { id: ids.gscacc } });
  assert.equal(acc!.integrationId, null);
  assert.equal(acc!.isActive, false);
  const r = (await admin.call(`/api/v1/google/sources/gsc/${ids.gscacc}/report?range=28d`)).json;
  assert.ok(r.totals.clicks > 0, "historical data retained");
  assert.equal(r.source, "API_STALE");
});
