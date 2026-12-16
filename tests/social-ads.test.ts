/**
 * Phase 4 — Facebook Pages, content calendar & approvals, Meta Ads, Google Ads — end to end against TEST-ONLY mocks.
 * Needs: mock Meta on :3198 (`meta-mock`), mock Google on :3199 (`google-mock`) and the app instance wired to both on
 * :3101 (`marketinghub-google-mock`).   Run: npx tsx --conditions=react-server --test tests/social-ads.test.ts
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
const META = "http://localhost:3198";
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

type Res = { status: number; json: any; text: string; headers: Headers };
type Client = { cookie: string; call: (p: string, init?: { method?: string; body?: unknown; form?: FormData; headers?: Record<string, string> }) => Promise<Res> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    cookie,
    call: async (p, init = {}) => {
      const res = await fetch(`${BASE}${p}`, {
        method: init.method ?? (init.body || init.form ? "POST" : "GET"),
        redirect: "manual",
        headers: { cookie, origin: BASE, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
        body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined),
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text, headers: res.headers };
    },
  };
}
const cron = (job: string) => fetch(`${BASE}/api/cron/run?job=${job}`, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).then((r) => r.json());
const metaState = () => fetch(`${META}/__state`).then((r) => r.json());
const seed = (s: string) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967295;
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => ymd(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 864e5));
const pacificYesterday = () => addDays(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()), -1);
const future = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const PNG = () => new Blob([Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a90000000049454e44ae426082", "hex")], { type: "image/png" });

let admin: Client, leo: Client, mia: Client, daniel: Client;
let companyId: string;
const ids: Record<string, string> = {};

before(async () => {
  await Promise.all([fetch(`${META}/__reset`), fetch("http://localhost:3199/__reset")]); // mocks keep state between runs
  [admin, leo, mia, daniel] = await Promise.all([login("admin@marketinghub.test"), login("leo@marketinghub.test"), login("mia@marketinghub.test"), login("daniel.manager@marketinghub.test")]);
  const c = await admin.call("/api/v1/companies", { body: { name: `ZZ Social Ads Test ${Date.now()}` } });
  assert.equal(c.status, 200, c.text);
  companyId = c.json.id;
  ids.leo = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  ids.mia = (await admin.call("/api/v1/users?q=Mia")).json.items[0].id;
  await admin.call(`/api/v1/companies/${companyId}/members`, { method: "PUT", body: { userIds: [ids.leo] } });
});

after(async () => {
  if (companyId) await db.company.delete({ where: { id: companyId } }).catch(() => {});
  await db.$disconnect();
});

async function metaOAuth(products: string) {
  const start = await admin.call(`/api/v1/oauth/meta/start?companyId=${companyId}&products=${products}`);
  assert.equal(start.status, 307, start.text);
  const dialog = new URL(start.headers.get("location")!);
  const stateCookie = start.headers.get("set-cookie")!.split(";")[0];
  const fb = await fetch(dialog, { redirect: "manual" });
  return { dialog, callback: fb.headers.get("location")!, stateCookie };
}

test("Meta login: admin only, signed state, long-lived token stored encrypted for each product", async () => {
  assert.equal((await leo.call(`/api/v1/oauth/meta/start?companyId=${companyId}&products=pages`)).status, 403);
  const { callback: noCookieCb } = await metaOAuth("pages");
  const nc = await admin.call(noCookieCb.replace(BASE, ""));
  assert.equal(new URL(nc.headers.get("location") ?? "http://x").searchParams.get("error"), "state", "only an error code travels in the URL");
  const { dialog, callback, stateCookie } = await metaOAuth("pages,ads");
  assert.match(dialog.searchParams.get("scope")!, /pages_manage_posts/);
  assert.match(dialog.searchParams.get("scope")!, /ads_read/);
  const forged = await admin.call(callback.replace(/state=[^&]+/, "state=forged").replace(BASE, ""), { headers: { cookie: `${admin.cookie}; ${stateCookie}` } });
  assert.match(decodeURIComponent(forged.headers.get("location") ?? ""), /error=/);
  const { callback: cb2, stateCookie: sc2 } = await metaOAuth("pages,ads");
  const done = await admin.call(cb2.replace(BASE, ""), { headers: { cookie: `${admin.cookie}; ${sc2}` } });
  const loc = decodeURIComponent(done.headers.get("location") ?? "");
  assert.match(loc, /connected=pages,ads/, loc);
  const m = (await admin.call(`/api/v1/meta/companies/${companyId}`)).json;
  assert.equal(m.integrations.length, 2);
  assert.ok(!JSON.stringify(m).includes("meta-long"), "token never returned");
  for (const i of m.integrations) ids[`meta_${i.product}`] = i.id;
  const cred = await db.apiCredential.findFirst({ where: { integrationId: ids.meta_pages, key: "userToken" } });
  assert.ok(cred && !cred.encrypted.includes("meta-long"), "stored encrypted");
  const integ = await db.integration.findUnique({ where: { id: ids.meta_pages } });
  const days = (integ!.tokenExpiresAt!.getTime() - Date.now()) / 864e5;
  assert.ok(days > 55 && days < 61, `long-lived token (~60 days), got ${days}`);
  assert.equal((await leo.call(`/api/v1/meta/companies/${companyId}`)).status, 403, "members can't see connection settings");
});

test("Pages: discover across portfolios, link stores the page token server-side, insights fall back from retired metrics", async () => {
  const items = (await admin.call(`/api/v1/meta/connections/${ids.meta_pages}/discover`)).json;
  const p501 = items.find((x: any) => x.externalId === "501");
  assert.match(p501.detail, /Portfolio: Mock Agency Portfolio/);
  assert.ok(items.find((x: any) => x.externalId === "502").note, "read-only page is flagged");
  const ig = items.find((x: any) => x.kind === "instagram");
  assert.equal(ig.linkable, false, "Instagram is architecture-ready but not linkable yet");
  assert.ok(!JSON.stringify(items).includes("page-token"), "no page tokens in discovery");
  assert.equal((await leo.call(`/api/v1/meta/connections/${ids.meta_pages}/discover`)).status, 403);
  assert.equal((await admin.call(`/api/v1/meta/connections/${ids.meta_pages}/link`, { body: { externalId: "999" } })).status, 400, "only accessible pages can be linked");

  const link = await admin.call(`/api/v1/meta/connections/${ids.meta_pages}/link`, { body: { externalId: "501" } });
  assert.equal(link.status, 200, link.text);
  ids.page = link.json.id;
  const acc = await db.socialAccount.findUnique({ where: { id: ids.page } });
  assert.ok(acc!.pageToken && !acc!.pageToken.includes("page-token"), "page token encrypted at rest");
  const sync = await admin.call(`/api/v1/social/accounts/${ids.page}/sync`, { method: "POST" });
  assert.equal(sync.status, 200, sync.text);
  assert.deepEqual(sync.json.unavailable, ["pageViews"], "only the metric with no accepted name is unavailable");
  const list = await leo.call(`/api/v1/social/accounts?companyId=${companyId}`);
  assert.ok(!list.text.includes("pageToken"), "account list never exposes tokens");

  const r = (await admin.call(`/api/v1/social/accounts/${ids.page}/report?range=7d`)).json;
  assert.equal(r.source, "API");
  const end = pacificYesterday();
  const dayList = Array.from({ length: 7 }, (_, i) => addDays(end, -i));
  const expImp = dayList.reduce((a, d) => a + Math.round(900 + seed("page_impressions" + d) * 300), 0);
  const expReach = dayList.reduce((a, d) => a + Math.round(600 + seed("page_impressions_unique" + d) * 200), 0);
  assert.equal(r.range.end.slice(0, 10), end, "range ends on the last complete Pacific day");
  assert.equal(r.totals.impressions, expImp, "fell back to page_impressions with exact per-day mapping");
  assert.equal(r.totals.reach, expReach);
  assert.equal(r.totals.pageViews, null, "unavailable metric is null, not 0");
  assert.ok(r.comparable, "90-day backfill covers the previous period");
  const follows = (d: string) => Math.round(1000 + ((new Date(`${d}T00:00:00Z`).getTime() / 864e5) % 1000) * 0.5);
  assert.equal(r.followers.growth, follows(end) - follows(addDays(end, -7)));
  const imported = (await admin.call(`/api/v1/social/posts?companyId=${companyId}&origin=IMPORTED`)).json.items;
  assert.equal(imported.length, 2, "posts made on Facebook are imported");
  assert.ok(imported.every((p: any) => p.reach === 480 && p.metricsSource === "API"), "post reach via fallback metric");
});

test("Calendar workflow: member drafts → frozen while pending → manager approves → scheduler publishes exactly once", async () => {
  assert.equal((await leo.call("/api/v1/social/posts", { body: { accountId: ids.page, caption: "x", assigneeId: ids.mia } })).status, 403, "members can't assign to others");
  assert.equal((await leo.call("/api/v1/social/posts", { body: { accountId: ids.page, caption: "x", scheduledAt: new Date(Date.now() - 3600e3).toISOString() } })).status, 422, "no scheduling in the past");
  const c = await leo.call("/api/v1/social/posts", { body: { accountId: ids.page, title: "Teaser", caption: "Smile week starts Monday", hashtags: "#smile, dentist", scheduledAt: future(30) } });
  assert.equal(c.status, 200, c.text);
  ids.post = c.json.id;
  let p = (await leo.call(`/api/v1/social/posts/${ids.post}`)).json;
  assert.equal(p.assigneeId, ids.leo, "member's own post is assigned to them");
  assert.deepEqual(p.hashtags, ["smile", "dentist"]);
  assert.equal((await mia.call(`/api/v1/social/posts/${ids.post}`)).status, 404, "other companies can't see it");

  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}/submit`, { method: "POST" })).status, 200);
  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}`, { method: "PATCH", body: { caption: "sneaky edit" } })).status, 400, "frozen while pending");
  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}/approve`, { body: {} })).status, 403, "members can't approve");
  assert.equal((await daniel.call(`/api/v1/social/posts/${ids.post}/approve`, { body: {} })).status, 404, "managers of other companies can't approve");
  assert.equal((await admin.call(`/api/v1/social/posts/${ids.post}/reject`, { body: { note: "" } })).status, 400, "a note is required");
  assert.equal((await admin.call(`/api/v1/social/posts/${ids.post}/reject`, { body: { note: "Add the booking link" } })).status, 200);
  assert.ok(await db.notification.findFirst({ where: { userId: ids.leo, type: "POST_REJECTED" } }), "author notified");
  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}`, { method: "PATCH", body: { link: "https://mockdental.example/book" } })).status, 200);
  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}/submit`, { method: "POST" })).status, 200);
  assert.equal((await admin.call(`/api/v1/social/posts/${ids.post}/approve`, { body: {} })).status, 200);
  p = (await admin.call(`/api/v1/social/posts/${ids.post}`)).json;
  assert.equal(p.status, "SCHEDULED", "approved + future time on a connected page");
  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}/publish`, { method: "POST" })).status, 403, "members can't publish");

  const before = (await metaState()).published.length;
  await cron("socialPublish");
  assert.equal((await db.socialPost.findUnique({ where: { id: ids.post } }))!.status, "SCHEDULED", "not due yet");
  await db.socialPost.update({ where: { id: ids.post }, data: { scheduledAt: new Date(Date.now() - 60_000) } });
  const run = await cron("socialPublish");
  assert.equal(run.socialPublish.published, 1, JSON.stringify(run));
  await cron("socialPublish");
  const st = await metaState();
  assert.equal(st.published.length, before + 1, "published exactly once");
  const sent = st.published.at(-1);
  assert.match(sent.message, /Smile week starts Monday\n\n#smile #dentist\n?/);
  assert.equal(sent.link, "https://mockdental.example/book");
  p = (await admin.call(`/api/v1/social/posts/${ids.post}`)).json;
  assert.equal(p.status, "PUBLISHED");
  assert.match(p.permalink, /^https:\/\/www\.facebook\.com\//);
  assert.ok(await db.notification.findFirst({ where: { userId: ids.leo, type: "POST_PUBLISHED" } }));
  assert.equal((await leo.call(`/api/v1/social/posts/${ids.post}`, { method: "PATCH", body: { caption: "late edit" } })).status, 400, "published posts are read-only");
});

test("Publishing: sniffed media, multi-photo posts, approval reset on edit, no double publish, failure on read-only page", async () => {
  const mk = async (body: Record<string, unknown>) => (await admin.call("/api/v1/social/posts", { body: { accountId: ids.page, ...body } })).json.id as string;
  const pid = await mk({ caption: "Before & after gallery" });
  const up = (file: Blob, name: string) => {
    const fd = new FormData();
    fd.append("file", file, name);
    return admin.call(`/api/v1/social/posts/${pid}/media`, { form: fd });
  };
  assert.equal((await up(new Blob(["<script>alert(1)</script>"], { type: "image/png" }), "evil.png")).status, 400, "bytes are sniffed, not the browser type");
  assert.equal((await up(PNG(), "one.png")).status, 200);
  assert.equal((await up(PNG(), "two.png")).status, 200);
  const media = (await admin.call(`/api/v1/social/posts/${pid}`)).json.media;
  assert.equal(media.length, 2);
  const leoMedia = await fetch(`${BASE}/api/v1/social/media/${media[0].id}`, { headers: { cookie: leo.cookie } });
  assert.equal(leoMedia.status, 200);
  assert.equal(leoMedia.headers.get("content-type"), "image/png");
  assert.equal(leoMedia.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await fetch(`${BASE}/api/v1/social/media/${media[0].id}`, { headers: { cookie: mia.cookie } })).status, 404);
  assert.equal((await leo.call(`/api/v1/social/posts/${pid}/media`, { form: (() => { const f = new FormData(); f.append("file", PNG(), "x.png"); return f; })() })).status, 403, "members can't change others' posts");

  await admin.call(`/api/v1/social/posts/${pid}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${pid}/approve`, { body: {} });
  assert.equal((await db.socialPost.findUnique({ where: { id: pid } }))!.status, "APPROVED", "no time → approved, ready to publish now");
  const before = (await metaState()).published.length;
  const [a, b] = await Promise.all([admin.call(`/api/v1/social/posts/${pid}/publish`, { method: "POST" }), admin.call(`/api/v1/social/posts/${pid}/publish`, { method: "POST" })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 400], "the publish claim is atomic");
  const st = await metaState();
  assert.equal(st.published.length, before + 1);
  assert.equal(st.published.at(-1).photos, 2, "one feed post with both photos attached");

  // Editing approved content sends it back for approval; a time-only change keeps approval.
  const p2 = await mk({ caption: "Approved copy", scheduledAt: future(120) });
  await admin.call(`/api/v1/social/posts/${p2}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${p2}/approve`, { body: {} });
  assert.equal((await admin.call(`/api/v1/social/posts/${p2}`, { method: "PATCH", body: { scheduledAt: future(240) } })).json.status, "SCHEDULED");
  assert.equal((await admin.call(`/api/v1/social/posts/${p2}`, { method: "PATCH", body: { caption: "Changed copy" } })).json.status, "DRAFT");

  // Read-only page (no CREATE_CONTENT): publishing fails clearly, nothing is faked.
  const l2 = await admin.call(`/api/v1/meta/connections/${ids.meta_pages}/link`, { body: { externalId: "502" } });
  const p3 = (await admin.call("/api/v1/social/posts", { body: { accountId: l2.json.id, caption: "Blog news" } })).json.id;
  await admin.call(`/api/v1/social/posts/${p3}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${p3}/approve`, { body: {} });
  const fail = await admin.call(`/api/v1/social/posts/${p3}/publish`, { method: "POST" });
  assert.equal(fail.status, 400);
  assert.match(fail.json.error, /Publishing failed: Meta: \(#200\)/);
  const row = await db.socialPost.findUnique({ where: { id: p3 } });
  assert.equal(row!.status, "FAILED");
  assert.equal(row!.externalId, null);
});

test("review4: video posts store the feed post id (no duplicate on sync); approvals are bound to what was reviewed; no self-approval; missed schedules aren't sent late", async () => {
  // Video: /videos returns a video id; the post id comes from the video's post_id, so sync matches it.
  const vid = (await admin.call("/api/v1/social/posts", { body: { accountId: ids.page, title: "Clinic tour", caption: "Take the tour" } })).json.id;
  const fd = new FormData();
  fd.append("file", new Blob([Buffer.concat([Buffer.from("00000018667479706d703432", "hex"), Buffer.alloc(64)])], { type: "video/mp4" }), "tour.mp4");
  assert.equal((await admin.call(`/api/v1/social/posts/${vid}/media`, { form: fd })).status, 200);
  await admin.call(`/api/v1/social/posts/${vid}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${vid}/approve`, { body: {} });
  const pub = await admin.call(`/api/v1/social/posts/${vid}/publish`, { method: "POST" });
  assert.equal(pub.status, 200, pub.text);
  assert.match(pub.json.externalId, /^501_\d+$/, "feed post id, not the video id");
  // A title edit on an approved VIDEO post resets approval (the title is published as the video title).
  const v2 = (await admin.call("/api/v1/social/posts", { body: { accountId: ids.page, title: "T1", caption: "c" } })).json.id;
  const fd2 = new FormData();
  fd2.append("file", new Blob([Buffer.concat([Buffer.from("00000018667479706d703432", "hex"), Buffer.alloc(64)])], { type: "video/mp4" }), "v.mp4");
  await admin.call(`/api/v1/social/posts/${v2}/media`, { form: fd2 });
  await admin.call(`/api/v1/social/posts/${v2}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${v2}/approve`, { body: {} });
  assert.equal((await admin.call(`/api/v1/social/posts/${v2}`, { method: "PATCH", body: { title: "T2" } })).json.status, "DRAFT");
  const sync = await admin.call(`/api/v1/social/accounts/${ids.page}/sync`, { method: "POST" });
  assert.equal(sync.status, 200, sync.text);
  assert.equal(await db.socialPost.count({ where: { accountId: ids.page, externalId: pub.json.externalId } }), 1, "sync matched the published video post");
  assert.equal((await db.socialPost.findUnique({ where: { id: vid } }))!.origin, "PLATFORM");

  // Stale review page: withdraw → edit → resubmit after the manager opened it → the old approval is refused.
  const pid = (await leo.call("/api/v1/social/posts", { body: { accountId: ids.page, caption: "v1 copy", scheduledAt: future(90) } })).json.id;
  await leo.call(`/api/v1/social/posts/${pid}/submit`, { method: "POST" });
  const seen = (await admin.call(`/api/v1/social/posts/${pid}`)).json.submittedAt;
  await leo.call(`/api/v1/social/posts/${pid}/withdraw`, { method: "POST" });
  await leo.call(`/api/v1/social/posts/${pid}`, { method: "PATCH", body: { caption: "v2 copy with a different link https://evil.example" } });
  await new Promise((r) => setTimeout(r, 5));
  await leo.call(`/api/v1/social/posts/${pid}/submit`, { method: "POST" });
  const stale = await admin.call(`/api/v1/social/posts/${pid}/approve`, { body: { submittedAt: seen } });
  assert.equal(stale.status, 400, "approval of a submission the reviewer didn't see is refused");
  assert.match(stale.json.error, /resubmitted since you opened it/);
  const fresh = (await admin.call(`/api/v1/social/posts/${pid}`)).json.submittedAt;
  assert.equal((await admin.call(`/api/v1/social/posts/${pid}/approve`, { body: { submittedAt: fresh } })).status, 200);

  // Four-eyes: a manager can't approve their own post while another reviewer exists (Super Admins excepted).
  const priya = await login("priya.manager@marketinghub.test");
  const priyaId = (await admin.call("/api/v1/users?q=Priya")).json.items[0].id;
  await db.company.update({ where: { id: companyId }, data: { managerId: priyaId } });
  const own = (await priya.call("/api/v1/social/posts", { body: { accountId: ids.page, caption: "Manager's own post" } })).json.id;
  assert.equal((await priya.call(`/api/v1/social/posts/${own}/submit`, { method: "POST" })).status, 200);
  const self = await priya.call(`/api/v1/social/posts/${own}/approve`, { body: {} });
  assert.equal(self.status, 403, self.text);
  assert.equal((await admin.call(`/api/v1/social/posts/${own}/approve`, { body: {} })).status, 200, "another reviewer can");
  await db.company.update({ where: { id: companyId }, data: { managerId: null } });

  // A scheduled post far past its time (scheduler/connection down) is not sent out of context.
  const late = (await admin.call("/api/v1/social/posts", { body: { accountId: ids.page, caption: "Black Friday — today only!", scheduledAt: future(60) } })).json.id;
  await admin.call(`/api/v1/social/posts/${late}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${late}/approve`, { body: {} });
  await db.socialPost.update({ where: { id: late }, data: { scheduledAt: new Date(Date.now() - 7 * 3600e3) } });
  const n0 = (await metaState()).published.length;
  const run = await cron("socialPublish");
  assert.equal(run.socialPublish.missed, 1, JSON.stringify(run));
  const lp = await db.socialPost.findUnique({ where: { id: late } });
  assert.equal(lp!.status, "APPROVED");
  assert.match(lp!.publishError!, /Missed its scheduled time/);
  assert.equal((await metaState()).published.length, n0, "nothing posted late");

  // Hardening: allow-lists use own keys only; bogus filters are ignored rather than 500.
  assert.equal((await admin.call(`/api/v1/oauth/meta/start?companyId=${companyId}&products=constructor`)).status, 400);
  const cr = await fetch(`${BASE}/api/cron/run?job=constructor`, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  assert.equal(cr.status, 400);
  assert.equal((await admin.call(`/api/v1/social/posts?companyId=${companyId}&status=BOGUS`)).status, 200);
});

test("Manual accounts: approval still required, recorded by hand, numbers labelled Manual entry", async () => {
  assert.equal((await leo.call("/api/v1/social/accounts", { body: { companyId, platform: "INSTAGRAM", name: "@mockdental" } })).status, 403, "members can't add accounts");
  const a = await admin.call("/api/v1/social/accounts", { body: { companyId, platform: "INSTAGRAM", name: "@mockdental", url: "https://instagram.com/mockdental" } });
  assert.equal(a.status, 200, a.text);
  ids.manual = a.json.id;
  const pid = (await leo.call("/api/v1/social/posts", { body: { accountId: ids.manual, caption: "Reel: 3 whitening myths", scheduledAt: future(60) } })).json.id;
  assert.equal((await leo.call(`/api/v1/social/posts/${pid}/mark-published`, { body: {} })).status, 400, "needs approval first");
  await leo.call(`/api/v1/social/posts/${pid}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${pid}/approve`, { body: {} });
  assert.equal((await db.socialPost.findUnique({ where: { id: pid } }))!.status, "APPROVED", "manual accounts are never auto-scheduled");
  assert.equal((await admin.call(`/api/v1/social/posts/${pid}/publish`, { method: "POST" })).status, 400, "no API publishing for manual accounts");
  assert.equal((await leo.call(`/api/v1/social/posts/${pid}/mark-published`, { body: { permalink: "https://instagram.com/p/abc" } })).status, 200);
  assert.equal((await leo.call(`/api/v1/social/posts/${pid}/metrics`, { body: { reach: 900, reactions: 80, comments: 12, shares: 5 } })).status, 200);
  const post = (await leo.call(`/api/v1/social/posts/${pid}`)).json;
  assert.equal(post.metricsSource, "MANUAL");

  const csv = (rows: string) => {
    const fd = new FormData();
    fd.append("file", new Blob([rows], { type: "text/csv" }), "ig.csv");
    return fd;
  };
  // review4: a manual ad account import without Impressions/Clicks is rejected (never stored as 0).
  const ma = await admin.call("/api/v1/ads/accounts", { body: { companyId, platform: "META", name: "Manual ads", currency: "GBP" } });
  assert.equal(ma.status, 200, ma.text);
  const noImpr = await admin.call(`/api/v1/ads/accounts/${ma.json.id}/import`, { form: csv(`Date,Campaign,Spend\n${addDays(ymd(new Date()), -1)},Brand,10\n`) });
  assert.equal(noImpr.status, 400);
  assert.match(noImpr.json.error, /Impressions/);
  const y = addDays(ymd(new Date()), -1);
  const body = `Date,Reach,Impressions,Followers,New followers\n${y},500,800,1200,4\n${y},1,1,1,1\n2099-01-01,1,1,1,1\n${addDays(y, -1)},400,700,1196,3\n`;
  assert.equal((await leo.call(`/api/v1/social/accounts/${ids.manual}/import`, { form: csv(body) })).status, 403, "members can't import");
  assert.equal((await admin.call(`/api/v1/social/accounts/${ids.page}/import`, { form: csv(body) })).status, 400, "API pages don't accept manual rows");
  const dry = (await admin.call(`/api/v1/social/accounts/${ids.manual}/import`, { form: (() => { const f = csv(body); f.append("dryRun", "1"); return f; })() })).json;
  assert.deepEqual([dry.valid, dry.failed], [2, 2]);
  assert.deepEqual(dry.errors.map((e: any) => e.row), [3, 4], "real spreadsheet row numbers");
  await admin.call(`/api/v1/social/accounts/${ids.manual}/import`, { form: csv(body) });
  const r = (await leo.call(`/api/v1/social/accounts/${ids.manual}/report?range=7d`)).json;
  assert.equal(r.source, "MANUAL");
  assert.equal(r.totals.reach, 900);
  assert.equal(r.followers.current, 1200);
  assert.equal(r.postTotals.engagementRate, 97 / 900, "engagement rate = (reactions+comments+shares) ÷ reach");
});

test("Meta Ads: paging, leads & purchases never double-counted, budgets in major units, archived spend kept, scoped access", async () => {
  const items = (await admin.call(`/api/v1/meta/connections/${ids.meta_ads}/discover`)).json;
  assert.equal(items[0].externalId, "act_901");
  const link = await admin.call(`/api/v1/meta/connections/${ids.meta_ads}/link`, { body: { externalId: "act_901" } });
  ids.metaAds = link.json.id;
  const s = await admin.call(`/api/v1/ads/accounts/${ids.metaAds}/sync`, { method: "POST" });
  assert.equal(s.status, 200, s.text);
  const r = (await leo.call(`/api/v1/ads/accounts/${ids.metaAds}/report?range=28d`)).json;
  assert.equal(r.account.currency, "GBP");
  const exp = await fetch(`${META}/__expected/ads?since=${r.range.start.slice(0, 10)}&until=${r.range.end.slice(0, 10)}`).then((x) => x.json());
  assert.ok(Math.abs(r.totals.spend - exp.spend) < 0.011, `spend ${r.totals.spend} vs ${exp.spend}`);
  assert.equal(r.totals.impressions, exp.impressions);
  assert.equal(r.totals.leads, exp.leads, "'lead' only — not lead + lead_grouped");
  assert.equal(r.totals.conversions, exp.purchases, "omni_purchase only — not ×3");
  assert.ok(Math.abs(r.totals.conversionValue - exp.value) < 0.011);
  assert.ok(Math.abs(r.totals.costPerLead - exp.spend / exp.leads) < 0.01);
  const c1 = await db.adCampaign.findFirst({ where: { accountId: ids.metaAds, externalId: "c1" } });
  assert.equal(Number(c1!.dailyBudget), 50, "minor units → 50.00 GBP");
  const old = await db.adCampaign.findFirst({ where: { accountId: ids.metaAds, externalId: "c-old" } });
  assert.ok(old?.removed, "deleted campaign with spend is kept, flagged removed");
  const adsets = (await admin.call(`/api/v1/ads/accounts/${ids.metaAds}/report?range=28d&level=adgroup`)).json.rows;
  assert.equal(adsets.length, 2);
  assert.ok(adsets.some((x: any) => x.name === "London 25-55" && x.budget === 25));

  assert.equal((await leo.call(`/api/v1/ads/accounts/${ids.metaAds}/sync`, { method: "POST" })).status, 403, "members view, managers sync");
  assert.equal((await mia.call(`/api/v1/ads/accounts/${ids.metaAds}/report`)).status, 404);
  assert.equal((await leo.call(`/api/v1/ads/accounts/${ids.metaAds}`, { method: "PATCH", body: { monthlyBudget: 1 } })).status, 403);
  assert.equal((await admin.call(`/api/v1/ads/accounts/${ids.metaAds}`, { method: "PATCH", body: { monthlyBudget: 1 } })).status, 200);
  const a1 = await cron("budgetAlerts");
  assert.ok(a1.budgetAlerts.alerts >= 1, JSON.stringify(a1));
  await cron("budgetAlerts");
  const alerts = await db.notification.count({ where: { companyId, type: "CAMPAIGN_ALERT", link: { contains: ids.metaAds } } });
  const admins = await db.user.count({ where: { role: "SUPER_ADMIN", isActive: true } });
  assert.equal(alerts, admins, "one alert per recipient per threshold per month");
});

test("Google Ads: MCC discovery with login-customer-id, GAQL paging, micros, Quality Score only where reported, search terms", async () => {
  const start = await admin.call(`/api/v1/oauth/google/start?companyId=${companyId}&products=ads`);
  const consent = start.headers.get("location")!;
  assert.match(consent, /auth%2Fadwords/);
  const stateCookie = start.headers.get("set-cookie")!.split(";")[0];
  const cb = (await fetch(consent, { redirect: "manual" })).headers.get("location")!;
  const done = await admin.call(cb.replace(BASE, ""), { headers: { cookie: `${admin.cookie}; ${stateCookie}` } });
  assert.match(decodeURIComponent(done.headers.get("location") ?? ""), /connected=ads/);
  const g = (await admin.call(`/api/v1/google/companies/${companyId}`)).json;
  const gid = g.integrations.find((i: any) => i.product === "ads").id;
  const found = (await admin.call(`/api/v1/google/connections/${gid}/discover`)).json;
  assert.deepEqual(found.map((x: any) => x.externalId).sort(), ["4445556666", "7778889999"], "client accounts only — no manager, no cancelled");
  assert.match(found.find((x: any) => x.externalId === "7778889999").detail, /via manager Mock Agency MCC/);
  const link = await admin.call(`/api/v1/google/connections/${gid}/link`, { body: { externalId: "7778889999" } });
  assert.equal(link.status, 200, link.text);
  ids.gads = link.json.id;
  assert.equal((await db.adAccount.findUnique({ where: { id: ids.gads } }))!.loginCustomerId, "1112223333");
  const s = await admin.call(`/api/v1/ads/accounts/${ids.gads}/sync`, { method: "POST" });
  assert.equal(s.status, 200, s.text);
  assert.ok(s.json.searchTerms > 25, "multi-page GAQL results");
  const r = (await admin.call(`/api/v1/ads/accounts/${ids.gads}/report?range=7d`)).json;
  assert.equal(r.totals.spend, Math.round(12.35 * 7 * 100) / 100, "cost_micros → currency");
  assert.equal(r.totals.conversions, 17.5);
  assert.equal(r.totals.leads, null, "Google Ads doesn't report Meta-style leads");
  const kw = (await admin.call(`/api/v1/ads/accounts/${ids.gads}/report?range=7d&level=keyword`)).json.rows;
  assert.equal(kw.find((k: any) => k.name === "emergency dentist").qualityScore, 7);
  assert.equal(kw.find((k: any) => k.name === "dentist open now").qualityScore, null, "no Quality Score is invented");
  const terms = (await admin.call(`/api/v1/ads/accounts/${ids.gads}/report?range=7d&level=search_terms`)).json.rows;
  assert.equal(terms.length, 2);
  assert.equal(terms[0].clicks, 140);
  const camp = (await admin.call(`/api/v1/ads/accounts/${ids.gads}/report?range=7d`)).json.rows[0];
  assert.equal(camp.budget, 40, "budget amount_micros → 40.00");
});

test("Security: generic integrations API can't create or clobber OAuth connections; disconnect detaches and revokes only unshared tokens", async () => {
  const list = await admin.call("/api/v1/integrations");
  assert.ok(!list.text.includes("meta-long") && !list.text.includes("page-token"), "no tokens in the integrations list");
  const clobber = await admin.call("/api/v1/integrations", { body: { provider: "meta_pages", companyId, values: {} } });
  assert.equal(clobber.status, 400, clobber.text);
  assert.equal((await db.integration.findUnique({ where: { id: ids.meta_pages } }))!.status, "CONNECTED");

  // A scheduled post on the page, then the page connection is removed through the generic DELETE.
  const pid = (await admin.call("/api/v1/social/posts", { body: { accountId: ids.page, caption: "Will not go out", scheduledAt: future(30) } })).json.id;
  await admin.call(`/api/v1/social/posts/${pid}/submit`, { method: "POST" });
  await admin.call(`/api/v1/social/posts/${pid}/approve`, { body: {} });
  const rev0 = (await metaState()).revoked.length;
  const del = await admin.call(`/api/v1/integrations/${ids.meta_pages}`, { method: "DELETE" });
  assert.equal(del.status, 200, del.text);
  const page = await db.socialAccount.findUnique({ where: { id: ids.page } });
  assert.equal(page!.integrationId, null);
  assert.equal(page!.pageToken, null, "page token deleted");
  assert.ok((await db.socialMetric.count({ where: { accountId: ids.page } })) > 0, "history kept");
  assert.equal((await metaState()).revoked.length, rev0, "ads connection still uses the same token → not revoked");
  await db.socialPost.update({ where: { id: pid }, data: { scheduledAt: new Date(Date.now() - 60_000) } });
  await cron("socialPublish");
  const p = await db.socialPost.findUnique({ where: { id: pid } });
  assert.equal(p!.status, "FAILED");
  assert.match(p!.publishError!, /isn't connected/);
  const r = (await admin.call(`/api/v1/social/accounts/${ids.page}/report?range=7d`)).json;
  assert.equal(r.source, "API_STALE", "disconnected API data is labelled");

  assert.equal((await admin.call(`/api/v1/meta/connections/${ids.meta_ads}/disconnect`, { method: "POST" })).status, 200);
  assert.equal((await metaState()).revoked.length, rev0 + 1, "last user of the token → revoked at Meta");
});

test("System-user token: verified with Meta, missing permissions reported per product, never expires; expiry warnings", async () => {
  assert.equal((await admin.call("/api/v1/meta/token", { body: { companyId, products: ["pages", "ads"], token: "not-a-real-token-xxxxxxxx" } })).status, 400);
  const r = await admin.call("/api/v1/meta/token", { body: { companyId, products: ["pages", "ads"], token: "meta-system-token-noads" } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.connected, r.json.missing], [["pages"], ["ads"]]);
  const integ = await db.integration.findFirst({ where: { companyId, provider: "meta_pages" } });
  assert.equal(integ!.tokenExpiresAt, null);
  await db.integration.update({ where: { id: integ!.id }, data: { tokenExpiresAt: new Date(Date.now() + 3 * 864e5) } });
  const j = await cron("metaTokenExpiry");
  assert.ok(j.metaTokenExpiry.warned >= 1, JSON.stringify(j));
  assert.ok(await db.notification.findFirst({ where: { companyId, type: "SYSTEM", title: { startsWith: "Meta connection expires" } } }));
});
