/**
 * Integrations added after the review: SMTP from Settings, Slack alerts, Ahrefs / Semrush domain metrics, Google Sheets
 * export of reports, and "report generated" notifications. Runs on the TEST instance (:3101) against TEST-ONLY mocks:
 * scripts/mock-seo.mjs (Slack webhook, Ahrefs, Semrush, SMTP on :2525) and scripts/mock-google.mjs (OAuth, Sheets).
 * A temporary "ZZ" company is used; global integrations saved here are removed afterwards.
 * Run: npx tsx --conditions=react-server --test tests/extras.test.ts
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
const GOOGLE = "http://localhost:3199";
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

type Res = { status: number; json: any; text: string; headers: Headers };
type Client = { cookie: string; call: (p: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<Res> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    cookie,
    call: async (p, init = {}) => {
      const res = await fetch(`${BASE}${p}`, { method: init.method ?? (init.body ? "POST" : "GET"), redirect: "manual", headers: { cookie, origin: BASE, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text, headers: res.headers };
    },
  };
}
const get = (u: string) => fetch(u).then((r) => r.json());
const cron = (job: string) => fetch(`${BASE}/api/cron/run?job=${job}`, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).then((r) => r.json());
const saveIntegration = (c: Client, provider: string, values: Record<string, string>) => c.call("/api/v1/integrations", { body: { provider, values } });

let admin: Client, priya: Client, leo: Client;
let companyId: string;
const ids: Record<string, string> = {};

before(async () => {
  await Promise.all([fetch(`${SEO}/__reset`), fetch(`${GOOGLE}/__reset`)]);
  [admin, priya, leo] = await Promise.all([login("admin@marketinghub.test"), login("priya.manager@marketinghub.test"), login("leo@marketinghub.test")]);
  const c = await admin.call("/api/v1/companies", { body: { name: `ZZ Extras Test ${Date.now()}` } });
  assert.equal(c.status, 200, c.text);
  companyId = c.json.id;
  ids.priya = (await admin.call("/api/v1/users?q=Priya")).json.items[0].id;
  ids.leo = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  await admin.call(`/api/v1/companies/${companyId}/members`, { method: "PUT", body: { userIds: [ids.leo] } });
  await db.company.update({ where: { id: companyId }, data: { managerId: ids.priya, targetCountry: "United Kingdom" } });
  // Earlier suites leave alert notifications behind — mark them as already forwarded so this suite sees only its own.
  await db.notification.updateMany({ where: { slackSentAt: null }, data: { slackSentAt: new Date() } });
});

after(async () => {
  await db.integration.deleteMany({ where: { provider: { in: ["smtp", "slack", "ahrefs", "semrush"] }, companyId: null } }).catch(() => {});
  if (companyId) await db.company.delete({ where: { id: companyId } }).catch(() => {});
  await db.$disconnect();
});

test("SMTP saved in Settings is used for email (test email, password reset); removing it falls back", async () => {
  assert.equal((await saveIntegration(admin, "smtp", { host: "localhost", port: "abc", from: "x@y.z" })).status, 400, "port must be numeric");
  const s = await saveIntegration(admin, "smtp", { host: "localhost", port: "2525", user: "mailer", pass: "mock-smtp-pass", from: "MarketingHub <noreply@zz.example>" });
  assert.equal(s.status, 200, s.text);
  ids.smtp = s.json.id;
  const list = (await admin.call("/api/v1/integrations")).json.connections.find((c: any) => c.id === ids.smtp);
  assert.ok(!JSON.stringify(list).includes("mock-smtp-pass"), "password never returned");
  assert.equal((await leo.call(`/api/v1/integrations/${ids.smtp}?action=test`, { body: {} })).status, 403);
  const t = await admin.call(`/api/v1/integrations/${ids.smtp}?action=test`, { body: { to: "ops@zz.example" } });
  assert.equal(t.status, 200, t.text);
  let smtp = await get(`${SEO}/__smtp`);
  assert.deepEqual([smtp.at(-1).to, smtp.at(-1).from], [["ops@zz.example"], "noreply@zz.example"]);
  assert.match(smtp.at(-1).subject, /test email$/);
  await fetch(`${BASE}/api/v1/auth/forgot-password`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ email: "leo@marketinghub.test" }) });
  smtp = await get(`${SEO}/__smtp`);
  assert.match(smtp.at(-1).subject, /^Reset your .+ password$/, "app emails go through the saved SMTP server");
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "forgot:" } } });

  assert.equal((await admin.call(`/api/v1/integrations/${ids.smtp}`, { method: "DELETE" })).status, 200);
  const before = (await get(`${SEO}/__smtp`)).length;
  await admin.call("/api/v1/integrations", { body: { provider: "smtp", values: { host: "localhost", port: "2599", from: "x@zz.example" } } });
  const bad = (await admin.call("/api/v1/integrations")).json.connections.find((c: any) => c.provider === "smtp");
  const failed = await admin.call(`/api/v1/integrations/${bad.id}?action=test`, { body: {} });
  assert.equal(failed.status, 400, "an unreachable SMTP server is reported, not a 500");
  assert.equal((await db.integration.findUnique({ where: { id: bad.id } }))!.status, "ERROR");
  await admin.call(`/api/v1/integrations/${bad.id}`, { method: "DELETE" });
  assert.equal((await get(`${SEO}/__smtp`)).length, before);
});

test("Slack: only real webhook URLs; alerts forwarded once each, escaped, task notifications stay in the app", async () => {
  assert.equal((await saveIntegration(admin, "slack", { webhookUrl: "https://evil.example/hook" })).status, 400);
  assert.equal((await saveIntegration(admin, "slack", { webhookUrl: "http://hooks.slack.com/services/T000/B000/x" })).status, 400, "https only");
  const s = await saveIntegration(admin, "slack", { webhookUrl: "https://hooks.slack.com/services/T000/B000/abcDEF123" });
  assert.equal(s.status, 200, s.text);
  ids.slack = s.json.id;
  const t = await admin.call(`/api/v1/integrations/${ids.slack}?action=test`, { body: {} });
  assert.equal(t.status, 200, t.text);
  assert.match((await get(`${SEO}/__slack`)).at(-1).text, /MarketingHub is connected/);

  // The same alert to two people → one Slack message; a task notification isn't forwarded.
  const title = `ZZ backlink lost: <script>&co ${Date.now()}`;
  await db.notification.createMany({ data: [ids.priya, ids.leo].map((userId) => ({ userId, companyId, type: "BACKLINK_LOST" as const, title, body: "https://blog.example/a no longer links", link: "/seo/backlinks" })) });
  await db.notification.create({ data: { userId: ids.leo, companyId, type: "TASK_ASSIGNED", title: "ZZ task for Leo", link: "/tasks" } });
  const before = (await get(`${SEO}/__slack`)).length;
  const r = await cron("slackAlerts");
  assert.ok(r.slackAlerts.sent >= 1, JSON.stringify(r));
  const posts = (await get(`${SEO}/__slack`)).slice(before);
  const mine = posts.filter((p: any) => p.text.includes("ZZ backlink lost"));
  assert.equal(mine.length, 1, "posted once");
  assert.ok(mine[0].text.includes("&lt;script&gt;&amp;co") && !mine[0].text.includes("<script>"), "Slack control characters escaped");
  assert.match(mine[0].text, /<http:\/\/localhost:3101\/seo\/backlinks\|Open in [^>]+>/, "link back to the app (named from Branding)");
  assert.match(mine[0].text, /ZZ Extras Test/, "company named");
  assert.ok(!posts.some((p: any) => p.text.includes("ZZ task for Leo")));
  assert.equal(await db.notification.count({ where: { title, slackSentAt: null } }), 0, "both copies marked as forwarded");
  const again = await cron("slackAlerts");
  assert.equal(again.slackAlerts.sent, 0, "nothing forwarded twice");

  // A webhook Slack rejects → error recorded on the connection (and the job reports it).
  await saveIntegration(admin, "slack", { webhookUrl: "https://hooks.slack.com/services/T999/B999/revoked" });
  assert.equal((await admin.call(`/api/v1/integrations/${ids.slack}?action=test`, { body: {} })).status, 502);
  assert.equal((await db.integration.findUnique({ where: { id: ids.slack } }))!.status, "ERROR");
  await saveIntegration(admin, "slack", { webhookUrl: "https://hooks.slack.com/services/T000/B000/abcDEF123" });
});

test("Scheduled reports notify their owner (\"report generated\"), and the alert reaches Slack", async () => {
  const s = await priya.call("/api/v1/report-schedules", { body: { name: "ZZ notify check", scopeType: "company", companyId, type: "backlinks", frequency: "WEEKLY", recipients: ["client@zz.example"], formats: ["csv"] } });
  assert.equal(s.status, 200, s.text);
  await db.reportSchedule.update({ where: { id: s.json.id }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
  await cron("reportSchedules");
  const n = await db.notification.findFirst({ where: { userId: ids.priya, type: "REPORT_READY", companyId }, orderBy: { createdAt: "desc" } });
  assert.ok(n, "owner notified");
  assert.match(n!.title, /^Scheduled report ready: /);
  assert.match(n!.body!, /Emailed to 1 recipient/);
  await cron("slackAlerts");
  assert.ok((await get(`${SEO}/__slack`)).some((p: any) => p.text.includes("Scheduled report ready")), "forwarded to Slack");
});

test("Ahrefs and Semrush: domain metrics via their APIs, labelled per provider; keys stay server-side", async () => {
  const comp = await admin.call("/api/v1/competitors", { body: { companyId, name: "Rival One Dental", domain: "rival-one.example" } });
  assert.equal(comp.status, 200, comp.text);
  assert.equal((await admin.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "rival-one.example", parts: ["overview"], provider: "ahrefs" } })).status, 400, "not configured yet");
  assert.equal((await saveIntegration(admin, "ahrefs", { apiKey: "mock-ahrefs" })).status, 200);
  assert.equal((await saveIntegration(admin, "semrush", { apiKey: "mock-semrush" })).status, 200);

  assert.equal((await leo.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "rival-one.example", parts: ["overview"], provider: "ahrefs" } })).status, 403, "paid calls: managers");
  assert.equal((await priya.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "rival-one.example", parts: ["keywords"], provider: "ahrefs" } })).status, 400, "keyword lists come from DataForSEO or an import");
  const a = await priya.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "rival-one.example", parts: ["overview"], provider: "ahrefs" } });
  assert.equal(a.status, 200, a.text);
  assert.ok(!a.text.includes("mock-ahrefs"), "key never returned");
  const calls = await get(`${SEO}/__seo-api`);
  const ah = calls.filter((c: any) => c.provider === "ahrefs");
  assert.equal(ah.length, 3, "domain-rating + metrics + backlinks-stats");
  assert.ok(ah.every((c: any) => c.auth === "Bearer mock-ahrefs" && /^\d{4}-\d{2}-\d{2}$/.test(c.query.date) && c.query.target === "rival-one.example"));
  assert.equal(ah.find((c: any) => c.path.endsWith("/metrics")).query.country, "gb", "company's target country");
  const snapA = await db.domainSnapshot.findFirst({ where: { companyId, domain: "rival-one.example", provider: "Ahrefs API" } });
  assert.deepEqual([snapA!.source, snapA!.domainRank, snapA!.rankScale, snapA!.organicKeywords, snapA!.organicTop3, snapA!.organicTraffic, Number(snapA!.organicTrafficValue), snapA!.backlinks, snapA!.referringDomains], ["API", 43, "Ahrefs Domain Rating (0–100)", 1840, 120, 9100, 12345.67, 15400, 610], "USD cents converted");

  const s = await priya.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "rival-one.example", parts: ["overview"], provider: "semrush" } });
  assert.equal(s.status, 200, s.text);
  const se = (await get(`${SEO}/__seo-api`)).filter((c: any) => c.provider === "semrush");
  assert.equal(se.find((c: any) => c.query.type === "domain_rank").query.database, "uk", "Semrush database for the UK");
  const snapS = await db.domainSnapshot.findFirst({ where: { companyId, domain: "rival-one.example", provider: "Semrush API" } });
  assert.deepEqual([snapS!.source, snapS!.domainRank, snapS!.rankScale, snapS!.organicKeywords, snapS!.organicTraffic, Number(snapS!.organicTrafficValue), snapS!.backlinks, snapS!.referringDomains], ["API", 38, "Semrush Authority Score (0–100)", 1840, 9100, 12346, 15400, 610]);

  // Errors: wrong key → 502 with Semrush's message; unknown domain → stored as "no data", never zeros.
  await saveIntegration(admin, "semrush", { apiKey: "wrong-key" });
  const bad = await priya.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "rival-one.example", parts: ["overview"], provider: "semrush" } });
  assert.equal(bad.status, 502, bad.text);
  assert.match(bad.json.error, /Semrush: ERROR 120/);
  await saveIntegration(admin, "semrush", { apiKey: "mock-semrush" });
  await admin.call("/api/v1/competitors", { body: { companyId, name: "Unknown Co", domain: "unknown-zz.example" } });
  const none = await priya.call("/api/v1/competitor-research/refresh", { body: { companyId, domain: "unknown-zz.example", parts: ["overview"], provider: "semrush" } });
  assert.equal(none.status, 200, none.text);
  const snapN = await db.domainSnapshot.findFirst({ where: { companyId, domain: "unknown-zz.example", provider: "Semrush API" } });
  assert.deepEqual([snapN!.organicKeywords, snapN!.backlinks, snapN!.domainRank], [null, null, null]);
  assert.ok(none.json.notes.some((n: string) => /no organic data/.test(n)));
});

test("Google Sheets: connect with drive.file, export a report as RAW values; managers only; single-company reports", async () => {
  const r = await priya.call("/api/v1/reports", { body: { scopeType: "company", companyId, type: "backlinks", periodKind: "MONTHLY" } });
  assert.equal(r.status, 200, r.text);
  const noConn = await priya.call(`/api/v1/reports/${r.json.id}?action=sheets`, { body: {} });
  assert.equal(noConn.status, 400);
  assert.match(noConn.json.error, /Connect Google Sheets/);

  // OAuth with the Sheets product (the mock consents immediately).
  const start = await admin.call(`/api/v1/oauth/google/start?companyId=${companyId}&products=sheets`);
  assert.equal(start.status, 307, start.text);
  const consent = new URL(start.headers.get("location")!);
  assert.ok(consent.searchParams.get("scope")!.split(" ").includes("https://www.googleapis.com/auth/drive.file"), "narrow Drive scope (only files the app creates)");
  const stateCookie = start.headers.get("set-cookie")!.split(";")[0];
  const back = (await fetch(consent, { redirect: "manual" })).headers.get("location")!;
  const done = await admin.call(back.replace(BASE, ""), { headers: { cookie: `${admin.cookie}; ${stateCookie}` } });
  assert.match(decodeURIComponent(done.headers.get("location") ?? ""), /connected=sheets/);

  assert.equal((await leo.call(`/api/v1/reports/${r.json.id}?action=sheets`, { body: {} })).status, 404, "members can't open a manager's report");
  const ex = await priya.call(`/api/v1/reports/${r.json.id}?action=sheets`, { body: {} });
  assert.equal(ex.status, 200, ex.text);
  assert.match(ex.json.url, /^https:\/\/docs\.google\.com\/spreadsheets\/d\//);
  const sheet = (await get(`${GOOGLE}/__sheets`)).find((s: any) => s.id === ex.json.spreadsheetId);
  assert.match(sheet.title, /^Backlink building report — ZZ Extras Test/);
  assert.equal(sheet.sheets[0], "Summary");
  assert.equal(sheet.valueInputOption, "RAW", "nothing is interpreted as a formula");
  assert.equal(sheet.values["'Summary'!A1"][0][0], sheet.title);
  assert.ok(await db.activityLog.findFirst({ where: { action: "report.sheets_export", entityId: r.json.id } }), "audited");

  const all = await admin.call("/api/v1/reports", { body: { scopeType: "all", type: "backlinks", periodKind: "MONTHLY" } });
  const allEx = await admin.call(`/api/v1/reports/${all.json.id}?action=sheets`, { body: {} });
  assert.equal(allEx.status, 400, "multi-company reports: download Excel instead");
  await db.report.delete({ where: { id: all.json.id } });
});
