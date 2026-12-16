/**
 * Phase 7 — centralized reporting end to end on the TEST instance (:3101). Emails are captured by the mock on :3197
 * (MAIL_CAPTURE_URL), AI summaries come from the mock AI providers. Everything lives in a temporary "ZZ …" company;
 * reports without a company (employee / all-company scope) are tracked and deleted afterwards.
 * Run: npx tsx --conditions=react-server --test tests/reports.test.ts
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
const MOCK = "http://localhost:3197";
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

type Res = { status: number; json: any; text: string; headers: Headers; bytes: Buffer };
type Client = { call: (p: string, init?: { method?: string; body?: unknown }) => Promise<Res> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    call: async (p, init = {}) => {
      const res = await fetch(`${BASE}${p}`, { method: init.method ?? (init.body ? "POST" : "GET"), headers: { cookie, origin: BASE, ...(init.body ? { "Content-Type": "application/json" } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
      const bytes = Buffer.from(await res.arrayBuffer());
      const text = bytes.toString("utf8");
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text, headers: res.headers, bytes };
    },
  };
}
const mails = (): Promise<any[]> => fetch(`${MOCK}/__mail`).then((r) => r.json());
const cron = (job: string) => fetch(`${BASE}/api/cron/run?job=${job}`, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).then((r) => r.json());

let admin: Client, leo: Client, mia: Client, priya: Client;
let companyId: string;
const ids: Record<string, string> = {};
const strayReports: string[] = [];

// The last complete month (what a MONTHLY report covers) and the month before it.
const now = new Date();
const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const inLastMonth = (d: number) => new Date(monthStart.getTime() - d * 864e5 + 12 * 3600e3);
const inPrevMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 10, 12));
const sec = (data: any, key: string) => data.sections.find((s: any) => s.key === key);
const kpi = (s: any, label: string) => s.kpis.find((k: any) => k.label === label)?.value;
async function report(c: Client, body: Record<string, unknown>) {
  const r = await c.call("/api/v1/reports", { body: { periodKind: "MONTHLY", ...body } });
  if (r.status === 200 && (body.scopeType === "employee" || body.scopeType === "all")) strayReports.push(r.json.id);
  return r;
}

before(async () => {
  await fetch(`${MOCK}/__reset`);
  [admin, leo, mia, priya] = await Promise.all([login("admin@marketinghub.test"), login("leo@marketinghub.test"), login("mia@marketinghub.test"), login("priya.manager@marketinghub.test")]);
  const c = await admin.call("/api/v1/companies", { body: { name: `ZZ Reports Test ${Date.now()}` } });
  assert.equal(c.status, 200, c.text);
  companyId = c.json.id;
  ids.site = (await admin.call(`/api/v1/companies/${companyId}/websites`, { body: { name: "Main site", url: "https://www.zzreports.example/" } })).json.id;
  ids.site2 = (await admin.call(`/api/v1/companies/${companyId}/websites`, { body: { name: "Shop", url: "https://shop.zzreports.example/" } })).json.id;
  ids.leo = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  ids.priya = (await admin.call("/api/v1/users?q=Priya")).json.items[0].id;
  ids.admin = (await db.user.findUnique({ where: { email: "admin@marketinghub.test" } }))!.id;
  await admin.call(`/api/v1/companies/${companyId}/members`, { method: "PUT", body: { userIds: [ids.leo] } });
  await db.company.update({ where: { id: companyId }, data: { managerId: ids.priya } });
  ids.project = (await db.project.create({ data: { companyId, name: "Spring launch", websiteId: ids.site } })).id;
  const t = (title: string, extra: Record<string, unknown>) => db.task.create({ data: { companyId, title, createdById: ids.admin, assigneeId: ids.leo, ...extra } });
  // Last month: 3 completed by Leo (2 in the project, one late); month before: 1. Pending: 2 (one overdue).
  await t("ZZ write landing copy", { status: "COMPLETED", completedAt: inLastMonth(5), dueDate: inLastMonth(4), projectId: ids.project });
  await t("ZZ fix meta tags", { status: "COMPLETED", completedAt: inLastMonth(10), dueDate: inLastMonth(15), projectId: ids.project });
  await t("=cmd|' /C calc'!A0 (ZZ)", { status: "COMPLETED", completedAt: inLastMonth(12), assigneeId: ids.priya });
  await t("ZZ old task", { status: "COMPLETED", completedAt: inPrevMonth });
  await t("ZZ overdue task", { status: "IN_PROGRESS", dueDate: inLastMonth(20) });
  await t("ZZ future task", { status: "NOT_STARTED", dueDate: new Date(Date.now() + 30 * 864e5) });
  const bl = (src: string, extra: Record<string, unknown>) => db.backlink.create({ data: { companyId, sourceUrl: src, refDomain: new URL(src).hostname, destinationUrl: "https://www.zzreports.example/", status: "PUBLISHED", publishedAt: inLastMonth(7), ...extra } });
  await bl("https://blog-one.example/post", { websiteId: ids.site, campaignType: "Guest post", assigneeId: ids.leo });
  await bl("https://dir-two.example/listing", { websiteId: ids.site2, campaignType: "Business directory" });
  await bl("https://gone-one.example/a", { status: "LOST", publishedAt: new Date(Date.now() - 300 * 864e5), lostAt: inLastMonth(6), lastCheckedAt: new Date() });
  await bl("https://gone-two.example/b", { status: "LOST", publishedAt: new Date(Date.now() - 300 * 864e5), lostAt: new Date(Date.now() - 200 * 864e5), lastCheckedAt: inLastMonth(3) });
});

after(async () => {
  if (strayReports.length) await db.report.deleteMany({ where: { id: { in: strayReports } } }).catch(() => {});
  if (companyId) await db.company.delete({ where: { id: companyId } }).catch(() => {});
  await db.$disconnect();
});

test("Catalogue: 17 report types, 6 scopes, 6 periods", async () => {
  const r = await leo.call("/api/v1/reports?catalogue=1");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.categories.length, 17);
  assert.deepEqual(r.json.scopes.map((s: any) => s.key), ["company", "website", "project", "campaign", "employee", "all"]);
  assert.deepEqual(r.json.periods, ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "CUSTOM"]);
});

test("Company report: tasks, previous-period comparison, employee contributions; missing data is stated, not invented", async () => {
  const r = await report(priya, { scopeType: "company", companyId, type: "complete" });
  assert.equal(r.status, 200, r.text);
  ids.full = r.json.id;
  const rep = (await priya.call(`/api/v1/reports/${ids.full}`)).json;
  assert.equal(rep.data.sections.length, 16, "complete report has every section");
  const work = sec(rep.data, "work");
  assert.equal(kpi(work, "Tasks completed"), 3);
  assert.equal(work.kpis[0].prev, 1, "previous month for comparison");
  assert.equal(kpi(work, "Pending now"), 2);
  assert.equal(kpi(work, "Overdue (due by period end)"), 1);
  assert.equal(work.tables[1].rows.length, 2, "pending task list");
  const prod = sec(rep.data, "productivity");
  const leoRow = prod.tables[0].rows.find((x: any) => x.employee?.startsWith("Leo"));
  assert.equal(leoRow.completed, 2, "employee-wise contribution");
  const links = sec(rep.data, "backlinks");
  assert.equal(kpi(links, "Links published"), 2);
  assert.equal(kpi(links, "Links lost"), 1, "a loss counts in the period it happened, not every time it's re-checked");
  assert.equal(kpi(links, "New referring domains"), 2);
  for (const k of ["ga4", "gsc", "meta_ads", "google_ads", "facebook"]) {
    const s = sec(rep.data, k);
    assert.ok(!s.available || s.kpis.every((x: any) => x.value == null || x.value === 0), `${k}: nothing fabricated without a connection`);
    if (!s.available) assert.ok(s.empty, `${k}: explains why`);
  }
  assert.match(rep.title, /^Complete digital marketing performance report — ZZ Reports Test \d+ — \w+ \d{4}$/);
  assert.equal((await mia.call(`/api/v1/reports/${ids.full}`)).status, 404, "other companies' reports are invisible");
  assert.ok(!(await mia.call("/api/v1/reports")).json.some((x: any) => x.id === ids.full));
  assert.ok((await priya.call(`/api/v1/reports?companyId=${companyId}`)).json.some((x: any) => x.id === ids.full));
  assert.ok((await admin.call(`/api/v1/reports?companyId=${companyId}`)).json.some((x: any) => x.id === ids.full));

  // Members: a manager's report (all tasks) stays with managers; their own report has only the tasks they can see.
  assert.equal((await leo.call(`/api/v1/reports/${ids.full}`)).status, 404);
  assert.ok(!(await leo.call("/api/v1/reports")).json.some((x: any) => x.id === ids.full));
  const mine = (await leo.call(`/api/v1/reports/${(await report(leo, { scopeType: "company", companyId, type: "productivity" })).json.id}`)).json;
  assert.equal(kpi(sec(mine.data, "work"), "Tasks completed"), 2, "Priya's task isn't on Leo's projects or assigned to him");
  assert.ok(!JSON.stringify(mine.data).includes("=cmd"));
  assert.equal(sec(mine.data, "productivity").tables[0].rows.length, 1);
});

test("Website, project, campaign and custom-period scopes filter the data", async () => {
  const web = (await leo.call(`/api/v1/reports/${(await report(leo, { scopeType: "website", companyId, scopeId: ids.site, type: "offpage" })).json.id}`)).json;
  assert.equal(kpi(sec(web.data, "backlinks"), "Links published"), 1, "only the chosen website's links");
  assert.equal(kpi(sec(web.data, "work"), "Tasks completed"), 2, "tasks of projects on that website");
  assert.equal((await report(leo, { scopeType: "project", companyId, scopeId: ids.project, type: "productivity" })).status, 404, "members: only their assigned projects");
  const pr = await report(priya, { scopeType: "project", companyId, scopeId: ids.project, type: "productivity" });
  assert.equal(pr.status, 200, pr.text);
  const proj = (await priya.call(`/api/v1/reports/${pr.json.id}`)).json;
  assert.equal(kpi(sec(proj.data, "work"), "Tasks completed"), 2);
  const camp = (await leo.call(`/api/v1/reports/${(await report(leo, { scopeType: "campaign", companyId, scopeId: "Guest post", type: "offpage" })).json.id}`)).json;
  assert.equal(kpi(sec(camp.data, "backlinks"), "Links published"), 1, "only that campaign type");
  assert.equal(sec(camp.data, "work").available, false, "tasks aren't per campaign — said so");

  const from = inLastMonth(14).toISOString().slice(0, 10);
  const to = inLastMonth(1).toISOString().slice(0, 10);
  const cust = (await priya.call(`/api/v1/reports/${(await report(priya, { scopeType: "company", companyId, type: "productivity", periodKind: "CUSTOM", from, to, sections: ["work"] })).json.id}`)).json;
  assert.deepEqual([cust.data.period.start, cust.data.period.end], [from, to]);
  assert.equal(cust.data.sections.length, 1, "chosen sections only");
  assert.equal(kpi(cust.data.sections[0], "Tasks completed"), 3);

  assert.equal((await report(leo, { scopeType: "company", companyId, type: "productivity", periodKind: "CUSTOM", from: to, to: from })).status, 400, "end before start");
  assert.equal((await report(leo, { scopeType: "website", companyId, scopeId: "nope", type: "offpage" })).status, 400);
  assert.equal((await report(leo, { scopeType: "company", companyId, type: "nope" })).status, 400);
  assert.equal((await report(mia, { scopeType: "company", companyId, type: "complete" })).status, 404, "no access to the company");
});

test("Employee and all-company reports: who may create and open them", async () => {
  const own = await report(leo, { scopeType: "employee", type: "productivity" });
  assert.equal(own.status, 200, own.text);
  const ownRep = (await leo.call(`/api/v1/reports/${own.json.id}`)).json;
  assert.ok(kpi(sec(ownRep.data, "work"), "Tasks completed") >= 2, "Leo's own completed tasks");
  assert.ok(ownRep.data.sections.every((s: any) => s.key === "work" || s.key === "productivity"));
  assert.equal((await report(leo, { scopeType: "employee", scopeId: ids.priya, type: "productivity" })).status, 403, "members report only on themselves");
  const byMgr = await report(priya, { scopeType: "employee", scopeId: ids.leo, companyId, type: "productivity" });
  assert.equal(byMgr.status, 200, byMgr.text);
  assert.equal((await leo.call(`/api/v1/reports/${byMgr.json.id}`)).status, 200, "the employee can read a report about them");
  assert.equal((await mia.call(`/api/v1/reports/${byMgr.json.id}`)).status, 404);

  assert.equal((await report(leo, { scopeType: "all", type: "complete" })).status, 403, "all-company reports: managers");
  const all = await report(admin, { scopeType: "all", type: "offpage" });
  assert.equal(all.status, 200, all.text);
  const allRep = (await admin.call(`/api/v1/reports/${all.json.id}`)).json;
  assert.ok(allRep.data.scope.companies.length > 1);
  assert.equal((await priya.call(`/api/v1/reports/${all.json.id}`)).status, 404, "spans companies: creator and Super Admins only");
});

test("Exports: PDF, Excel and CSV downloads", async () => {
  const pdf = await priya.call(`/api/v1/reports/${ids.full}?export=pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.headers.get("content-disposition")!, /^attachment; filename="Complete-digital-marketing-performance-report-[\w.-]+\.pdf"$/);
  const xlsx = await priya.call(`/api/v1/reports/${ids.full}?export=xlsx`);
  assert.equal(xlsx.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(xlsx.bytes.subarray(0, 2).toString(), "PK", "zip container");
  const csv = await priya.call(`/api/v1/reports/${ids.full}?export=csv`);
  assert.match(csv.headers.get("content-type")!, /^text\/csv/);
  assert.match(csv.text, /,Tasks completed,3,1,\+200\.0%,int,,/);
  assert.ok(csv.text.includes("'=cmd|"), "task titles can't run as spreadsheet formulas");
  assert.equal((await priya.call(`/api/v1/reports/${ids.full}?export=docx`)).status, 400);
  assert.equal((await mia.call(`/api/v1/reports/${ids.full}?export=pdf`)).status, 404);
});

test("AI executive summary: drafted from the report's numbers, emailed only after a manager approves it", async () => {
  assert.equal((await leo.call(`/api/v1/reports/${ids.full}?action=send`, { body: { recipients: ["client@zz.example"], formats: ["pdf"] } })).status, 404, "members can't open, let alone email, a manager's report");
  const leoOwn = (await report(leo, { scopeType: "company", companyId, type: "backlinks" })).json.id;
  assert.equal((await leo.call(`/api/v1/reports/${leoOwn}?action=send`, { body: { recipients: ["client@zz.example"], formats: ["pdf"] } })).status, 403, "members can't email reports");
  const sum = await priya.call(`/api/v1/reports/${ids.full}?action=summary`, { body: { provider: "anthropic" } });
  assert.equal(sum.status, 200, sum.text);
  const gen = await db.aiGeneration.findUnique({ where: { id: sum.json.id } });
  assert.deepEqual([gen!.kind, gen!.refType, gen!.refId, gen!.status], ["report_executive", "report", ids.full, "DRAFT"]);
  assert.ok(JSON.stringify(gen!.context).includes("Tasks completed"), "numbers-only context");
  assert.ok(!JSON.stringify(gen!.context).includes("ZZ write landing copy"), "no free text from tasks in the AI context");
  assert.equal((await priya.call(`/api/v1/reports/${ids.full}?export=csv`)).text.includes("Executive summary"), false, "draft not in exports");

  const q = await priya.call(`/api/v1/reports/${ids.full}?action=send`, { body: { recipients: ["Client@ZZ.example", "boss@zz.example", "client@zz.example"], formats: ["pdf", "xlsx", "csv"], waitForSummary: true } });
  assert.equal(q.status, 200, q.text);
  assert.equal(q.json.queued, true);
  let rep = await db.report.findUnique({ where: { id: ids.full } });
  assert.deepEqual([rep!.delivery, rep!.recipients], ["AWAITING_APPROVAL", ["client@zz.example", "boss@zz.example"]], "recipients normalised & de-duplicated");
  assert.equal((await db.aiGeneration.findUnique({ where: { id: sum.json.id } }))!.status, "PENDING_APPROVAL", "submitted for approval");
  assert.ok(await db.notification.findFirst({ where: { companyId, type: "AI_SUBMITTED", link: `/ai/${sum.json.id}` } }), "reviewers told");
  assert.equal((await mails()).length, 0, "nothing sent yet");

  assert.equal((await priya.call(`/api/v1/ai/generations/${sum.json.id}/approve`, { body: {} })).status, 403, "four-eyes: not your own draft");
  const ap = await admin.call(`/api/v1/ai/generations/${sum.json.id}/approve`, { body: {} });
  assert.equal(ap.status, 200, ap.text);
  rep = await db.report.findUnique({ where: { id: ids.full } });
  assert.equal(rep!.delivery, "SENT");
  assert.equal(rep!.aiSummary, gen!.output);
  const out = await mails();
  assert.deepEqual(out.map((m) => m.to).sort(), ["boss@zz.example", "client@zz.example"], "one email per recipient");
  assert.deepEqual(out[0].attachments.map((a: any) => a.contentType), ["application/pdf", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv; charset=utf-8"]);
  assert.equal(out[0].attachments[0].head.slice(0, 4), "%PDF");
  assert.match(out[0].html, /Executive summary/);
  assert.match(out[0].html, /http:\/\/localhost:3101\/reports\//);
  assert.ok(out[0].html.includes("ZZ Reports Test"));
  assert.ok((await priya.call(`/api/v1/reports/${ids.full}?export=csv`)).status === 200);

  // A replaced (older) summary draft can't overwrite the report's summary.
  const second = (await priya.call(`/api/v1/reports/${ids.full}?action=summary`, { body: { provider: "openai" } })).json.id;
  assert.ok(second);
  await db.report.update({ where: { id: ids.full }, data: { aiSummaryId: sum.json.id } });
  await priya.call(`/api/v1/ai/generations/${second}/submit`, { method: "POST" });
  assert.equal((await admin.call(`/api/v1/ai/generations/${second}/approve`, { body: {} })).status, 200);
  assert.equal((await db.report.findUnique({ where: { id: ids.full } }))!.aiSummary, gen!.output, "stale draft ignored");

  assert.equal((await priya.call(`/api/v1/reports/${ids.full}?action=send`, { body: { recipients: ["not-an-email"], formats: ["pdf"] } })).status, 400);
});

test("Schedules: managers configure recipients, sections and frequency; runs generate and email the report", async () => {
  const body = { name: "ZZ weekly client report", scopeType: "company", companyId, type: "productivity", frequency: "WEEKLY", recipients: ["client@zz.example"], formats: ["csv"], sections: ["work"] };
  assert.equal((await leo.call("/api/v1/report-schedules", { body })).status, 403, "members can't schedule");
  assert.equal((await priya.call("/api/v1/report-schedules", { body: { ...body, scopeType: "all", companyId: null } })).status, 403, "all-company schedules: Super Admins");
  assert.equal((await priya.call("/api/v1/report-schedules", { body: { ...body, frequency: "CUSTOM" } })).status, 400, "custom needs an interval");
  assert.equal((await priya.call("/api/v1/report-schedules", { body: { ...body, recipients: ["x@"] } })).status, 400);
  const s = await priya.call("/api/v1/report-schedules", { body });
  assert.equal(s.status, 200, s.text);
  ids.sched = s.json.id;
  const sched = await db.reportSchedule.findUnique({ where: { id: ids.sched } });
  assert.equal(sched!.nextRunAt!.getUTCDay(), 1, "weekly runs on Monday");
  assert.equal(sched!.nextRunAt!.getUTCHours(), 6);
  assert.equal((await mia.call(`/api/v1/report-schedules/${ids.sched}`, { method: "PATCH", body: { name: "hijack" } })).status, 404);
  assert.equal((await leo.call("/api/v1/report-schedules")).json.length, 0, "members don't see schedules");

  await fetch(`${MOCK}/__reset`);
  const run = await priya.call(`/api/v1/report-schedules/${ids.sched}?action=run`, { method: "POST" });
  assert.equal(run.status, 200, run.text);
  assert.equal(run.json.result, "sent");
  const rep = await db.report.findUnique({ where: { id: run.json.reportId } });
  assert.deepEqual([rep!.scheduleId, rep!.periodKind, rep!.sections, rep!.delivery], [ids.sched, "WEEKLY", ["work"], "SENT"]);
  const m = await mails();
  assert.equal(m.length, 1);
  assert.deepEqual(m[0].attachments.map((a: any) => a.filename.split(".").pop()), ["csv"]);

  // Custom interval + AI summary: the email waits for approval.
  assert.equal((await priya.call(`/api/v1/report-schedules/${ids.sched}`, { method: "PATCH", body: { frequency: "CUSTOM", intervalDays: 14, aiSummary: true } })).status, 200);
  assert.equal((await priya.call(`/api/v1/report-schedules/${ids.sched}?action=run`, { method: "POST" })).status, 400, "a second run within a minute is refused (no duplicate emails)");
  await db.reportSchedule.update({ where: { id: ids.sched }, data: { lastRunAt: new Date(Date.now() - 120_000) } });
  const run2 = await priya.call(`/api/v1/report-schedules/${ids.sched}?action=run`, { method: "POST" });
  assert.equal(run2.json.result, "awaiting summary approval");
  const rep2 = await db.report.findUnique({ where: { id: run2.json.reportId } });
  assert.equal(rep2!.delivery, "AWAITING_APPROVAL");
  assert.equal(rep2!.periodEnd.getTime() - rep2!.periodStart.getTime(), 13 * 864e5, "14-day period");
  const g2 = await db.aiGeneration.findFirst({ where: { refType: "report", refId: rep2!.id } });
  assert.equal(g2!.status, "PENDING_APPROVAL");
  assert.ok(await db.notification.findFirst({ where: { companyId, type: "AI_SUBMITTED", link: `/ai/${g2!.id}` } }), "reviewers told");
  assert.equal((await mails()).length, 1, "not sent before approval");

  // Hourly job: due schedules run; paused ones don't.
  await db.reportSchedule.update({ where: { id: ids.sched }, data: { nextRunAt: new Date(Date.now() - 60_000), aiSummary: false } });
  const job = await cron("reportSchedules");
  assert.ok(job.reportSchedules.sent >= 1, JSON.stringify(job));
  const after1 = await db.reportSchedule.findUnique({ where: { id: ids.sched } });
  assert.ok(after1!.nextRunAt! > new Date(), "advanced to the next period");
  assert.equal((await mails()).length, 2);
  await priya.call(`/api/v1/report-schedules/${ids.sched}`, { method: "PATCH", body: { isActive: false } });
  await db.reportSchedule.update({ where: { id: ids.sched }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
  await cron("reportSchedules");
  assert.equal((await mails()).length, 2, "paused schedule skipped");

  const list = (await priya.call("/api/v1/report-schedules")).json;
  assert.ok(list.some((x: any) => x.id === ids.sched && x.reports.length === 1));
  assert.equal((await priya.call(`/api/v1/report-schedules/${ids.sched}`, { method: "DELETE" })).status, 200);
});

test("Review fixes: multi-company summaries stay with Super Admins; employee scope; schedule creator re-checked", async () => {
  // A summary of an all-company report holds every client's numbers: no company, visible to creator + Super Admins.
  const all = await report(admin, { scopeType: "all", type: "backlinks" });
  const sum = await admin.call(`/api/v1/reports/${all.json.id}?action=summary`, { body: { provider: "anthropic" } });
  assert.equal(sum.status, 200, sum.text);
  const g = await db.aiGeneration.findUnique({ where: { id: sum.json.id } });
  assert.equal(g!.companyId, null);
  assert.equal((await priya.call(`/api/v1/ai/generations/${g!.id}`)).status, 404, "a manager of one company can't see it");
  assert.equal((await leo.call(`/api/v1/ai/generations/${g!.id}`)).status, 404);
  assert.ok(!(await priya.call(`/api/v1/ai/generations?companyId=${companyId}`)).json.items.some((x: any) => x.id === g!.id));
  assert.equal((await admin.call(`/api/v1/ai/generations/${g!.id}`)).status, 200);
  await db.aiGeneration.delete({ where: { id: g!.id } });

  // An employee report covers only the companies that person works in.
  const emp = await report(priya, { scopeType: "employee", scopeId: ids.leo, type: "productivity" });
  const empData = (await priya.call(`/api/v1/reports/${emp.json.id}`)).json.data;
  const leoCompanies = (await db.companyMember.findMany({ where: { userId: ids.leo }, select: { companyId: true } })).map((m) => m.companyId);
  assert.ok(empData.scope.companies.length > 0 && empData.scope.companies.every((c: any) => leoCompanies.includes(c.id)), "never the requester's other clients");

  // A schedule runs with its creator's rights — a creator who is no longer a manager stops it, visibly.
  const s = (await priya.call("/api/v1/report-schedules", { body: { name: "ZZ creator check", scopeType: "company", companyId, type: "backlinks", frequency: "WEEKLY", recipients: ["client@zz.example"], formats: ["csv"] } })).json.id;
  await db.reportSchedule.update({ where: { id: s }, data: { createdById: ids.leo } });
  const r = await admin.call(`/api/v1/report-schedules/${s}?action=run`, { method: "POST" });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /no longer a manager/);
  assert.match((await db.reportSchedule.findUnique({ where: { id: s } }))!.lastError!, /no longer a manager/);
  await db.reportSchedule.delete({ where: { id: s } });
});

test("Deleting reports: members only their own", async () => {
  const mine = (await report(priya, { scopeType: "company", companyId, type: "backlinks" })).json.id;
  assert.equal((await leo.call(`/api/v1/reports/${mine}`, { method: "DELETE" })).status, 404, "not visible to members");
  const leoOwn = (await report(leo, { scopeType: "company", companyId, type: "backlinks" })).json.id;
  assert.equal((await mia.call(`/api/v1/reports/${leoOwn}`, { method: "DELETE" })).status, 404);
  assert.equal((await leo.call(`/api/v1/reports/${leoOwn}`, { method: "DELETE" })).status, 200, "members delete their own");
  assert.equal((await priya.call(`/api/v1/reports/${mine}`, { method: "DELETE" })).status, 200);
  assert.equal((await priya.call(`/api/v1/reports/${mine}`)).status, 404);
});
