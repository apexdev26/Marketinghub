/**
 * End-to-end API & role-permission tests. Requires a running app with seed data:
 *   npm run db:local   (terminal 1)
 *   npm run build && npm start   (terminal 2)
 *   npm test   (terminal 3)       BASE_URL defaults to http://localhost:3000
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3102"; // plain test instance (scripts/start-test-instance.mjs)
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

type Client = { cookie: string; call: (path: string, init?: { method?: string; body?: unknown }) => Promise<{ status: number; json: any }> };

async function login(email: string, password = PASSWORD): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  assert.equal(r.status, 200, `login ${email} failed: ${r.status}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    cookie,
    call: async (path, init = {}) => {
      const res = await fetch(`${BASE}${path}`, {
        method: init.method ?? (init.body ? "POST" : "GET"),
        headers: { cookie, ...(init.body ? { "Content-Type": "application/json" } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    },
  };
}

let admin: Client, manager: Client, member: Client, otherMember: Client;
before(async () => {
  [admin, manager, member, otherMember] = await Promise.all([
    login("admin@marketinghub.test"),
    login("priya.manager@marketinghub.test"),
    login("leo@marketinghub.test"), // member of Brightsmile + Apex only
    login("mia@marketinghub.test"), // member of Northwind + Greenleaf only
  ]);
});

test("health endpoint reports DB ok", async () => {
  const r = await fetch(`${BASE}/api/health`);
  assert.equal(r.status, 200);
});

test("unauthenticated API calls are rejected", async () => {
  const r = await fetch(`${BASE}/api/v1/tasks`);
  assert.equal(r.status, 401);
});

test("wrong password gives generic 401", async () => {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@marketinghub.test", password: "nope-nope-nope" }) });
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error, "Invalid email or password");
});

test("cross-origin mutation is blocked (CSRF)", async () => {
  const r = await fetch(`${BASE}/api/v1/companies`, { method: "POST", headers: { cookie: admin.cookie, origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" });
  assert.equal(r.status, 403);
});

test("company visibility follows role & assignment", async () => {
  const a = await admin.call("/api/v1/companies");
  const m = await manager.call("/api/v1/companies");
  const t = await member.call("/api/v1/companies");
  assert.equal(a.json.total, 4);
  assert.deepEqual(m.json.items.map((c: any) => c.name).sort(), ["Apex Legal Partners", "Brightsmile Dental"]);
  assert.deepEqual(t.json.items.map((c: any) => c.name).sort(), ["Apex Legal Partners", "Brightsmile Dental"]);
});

test("member cannot open another company's records (data isolation)", async () => {
  const all = await admin.call("/api/v1/companies?q=Northwind");
  const northwind = all.json.items[0];
  assert.equal((await member.call(`/api/v1/companies/${northwind.id}`)).status, 404);
  const tasks = await admin.call(`/api/v1/tasks?companyId=${northwind.id}&pageSize=5`);
  assert.equal((await member.call(`/api/v1/tasks/${tasks.json.items[0].id}`)).status, 404);
  const memberTasks = await member.call("/api/v1/tasks?pageSize=100");
  assert.ok(memberTasks.json.items.every((t: any) => ["Brightsmile Dental", "Apex Legal Partners"].includes(t.company.name)));
});

test("member cannot create companies, projects or users", async () => {
  assert.equal((await member.call("/api/v1/companies", { body: { name: "Hack Co" } })).status, 403);
  assert.equal((await member.call("/api/v1/users", { body: { fullName: "X Y", email: "x@y.test", role: "SUPER_ADMIN" } })).status, 403);
  const c = (await member.call("/api/v1/companies")).json.items[0];
  assert.equal((await member.call("/api/v1/projects", { body: { companyId: c.id, name: "Rogue project" } })).status, 403);
});

test("manager cannot manage companies outside their scope", async () => {
  const nw = (await admin.call("/api/v1/companies?q=Northwind")).json.items[0];
  assert.equal((await manager.call(`/api/v1/companies/${nw.id}`, { method: "PATCH", body: { name: "Renamed" } })).status, 404);
  assert.equal((await manager.call(`/api/v1/companies/${nw.id}`, { method: "DELETE" })).status, 403);
});

test("validation errors return 422 with field details", async () => {
  const r = await admin.call("/api/v1/companies", { body: { name: "", website: "not-a-url" } });
  assert.equal(r.status, 422);
  assert.ok(r.json.details.name);
  assert.ok(r.json.details.website);
});

test("full task workflow: create → start → submit → revise → approve", async () => {
  const lookup = (await manager.call("/api/v1/lookup")).json;
  const brightsmile = lookup.companies.find((c: any) => c.name === "Brightsmile Dental");
  const detail = (await manager.call(`/api/v1/lookup?companyId=${brightsmile.id}`)).json;
  const leo = detail.members.find((m: any) => m.fullName === "Leo Martins");
  const project = detail.projects[0];

  const created = await manager.call("/api/v1/tasks", { body: { companyId: brightsmile.id, projectId: project.id, title: "Automated test task", priority: "HIGH", assigneeId: leo.id, dueDate: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10) } });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const id = created.json.id;

  // Assignee got a notification
  const notes = (await member.call("/api/v1/notifications?unread=1")).json;
  assert.ok(notes.items.some((n: any) => n.link === `/tasks/${id}`));

  // Member can't approve, can't complete directly, can't reassign
  assert.equal((await member.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status: "COMPLETED" } })).status, 403);
  assert.equal((await member.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { assigneeId: null } })).status, 403);

  assert.equal((await member.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status: "IN_PROGRESS", progress: 50 } })).status, 200);
  assert.equal((await member.call(`/api/v1/tasks/${id}/comments`, { body: { body: "Work note from test", isWorkNote: true } })).status, 200);
  assert.equal((await member.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status: "UNDER_REVIEW" } })).status, 200);
  assert.equal((await member.call(`/api/v1/tasks/${id}/review`, { body: { decision: "APPROVE" } })).status, 403);

  // Other company's member cannot even see it
  assert.equal((await otherMember.call(`/api/v1/tasks/${id}`)).status, 404);

  assert.equal((await manager.call(`/api/v1/tasks/${id}/review`, { body: { decision: "REJECT", note: "Add screenshots" } })).status, 200);
  let t = (await manager.call(`/api/v1/tasks/${id}`)).json;
  assert.equal(t.status, "REVISION_REQUIRED");

  await member.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status: "UNDER_REVIEW" } });
  assert.equal((await manager.call(`/api/v1/tasks/${id}/review`, { body: { decision: "APPROVE", note: "Great work" } })).status, 200);
  t = (await manager.call(`/api/v1/tasks/${id}`)).json;
  assert.equal(t.status, "COMPLETED");
  assert.equal(t.progress, 100);
  assert.ok(t.activities.length >= 5, "activity history recorded");

  // Audit log captured the approval
  const log = (await admin.call(`/api/v1/activity?q=Approved`)).json;
  assert.ok(log.items.some((a: any) => a.entityId === id));

  // Cleanup (members cannot delete)
  assert.equal((await member.call(`/api/v1/tasks/${id}`, { method: "DELETE" })).status, 403);
  assert.equal((await manager.call(`/api/v1/tasks/${id}`, { method: "DELETE" })).status, 200);
});

test("member can only create tasks for themselves inside assigned projects", async () => {
  const lookup = (await member.call("/api/v1/lookup")).json;
  const c = lookup.companies[0];
  const d = (await member.call(`/api/v1/lookup?companyId=${c.id}`)).json;
  const other = d.members.find((m: any) => m.fullName !== "Leo Martins");
  const bad = await member.call("/api/v1/tasks", { body: { companyId: c.id, projectId: d.projects[0].id, title: "Assign to someone else", assigneeId: other.id } });
  assert.equal(bad.status, 403);
  const noProject = await member.call("/api/v1/tasks", { body: { companyId: c.id, title: "No project task" } });
  assert.equal(noProject.status, 403);
  const ok = await member.call("/api/v1/tasks", { body: { companyId: c.id, projectId: d.projects[0].id, title: "My own task" } });
  assert.equal(ok.status, 200);
  await admin.call(`/api/v1/tasks/${ok.json.id}`, { method: "DELETE" });
});

test("integration credentials are encrypted and never returned", async () => {
  const save = await admin.call("/api/v1/integrations", { body: { provider: "pagespeed", values: { apiKey: "test-key-1234567890" } } });
  assert.equal(save.status, 200, JSON.stringify(save.json));
  const list = await admin.call("/api/v1/integrations");
  const raw = JSON.stringify(list.json);
  assert.ok(!raw.includes("test-key-1234567890"), "secret must not be returned");
  assert.ok(raw.includes("••••7890"), "only a hint is returned");
  assert.equal((await manager.call("/api/v1/integrations", { body: { provider: "pagespeed", values: { apiKey: "x" } } })).status, 403);
  assert.equal((await member.call("/api/v1/integrations")).status, 403);
  await admin.call(`/api/v1/integrations/${save.json.id}`, { method: "DELETE" });
});

test("CSV and Excel exports respect scope", async () => {
  const res = await fetch(`${BASE}/api/v1/tasks?format=csv`, { headers: { cookie: member.cookie } });
  assert.equal(res.status, 200);
  const csv = await res.text();
  assert.ok(csv.includes("Title,Company"));
  assert.ok(!csv.includes("Northwind"), "member export must not leak other companies");
  const x = await fetch(`${BASE}/api/v1/tasks?format=xlsx`, { headers: { cookie: admin.cookie } });
  assert.equal(x.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
});

// ── Regression tests from the Phase 1 review ──

const companyByName = async (name: string) => (await admin.call(`/api/v1/companies?q=${encodeURIComponent(name)}`)).json.items[0];

test("review#S1: companyId filter can't widen a manager's project scope", async () => {
  const nw = await companyByName("Northwind");
  const r = await manager.call(`/api/v1/projects?companyId=${nw.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.total, 0);
});

test("review#S2: colleague profiles only show companies/projects/stats inside the viewer's scope", async () => {
  const sara = (await admin.call("/api/v1/users?q=Sara")).json.items[0];
  const asLeo = (await member.call(`/api/v1/users/${sara.id}`)).json;
  const names = asLeo.companyMemberships.map((m: any) => m.company.name);
  assert.ok(!names.includes("Northwind Outdoor Gear") && !names.includes("Greenleaf SaaS"), `leaked: ${names}`);
  assert.ok(asLeo.projectAssignments.every((a: any) => ["Brightsmile Dental", "Apex Legal Partners"].includes(a.project.company.name)));
  const list = (await member.call("/api/v1/users?q=Sara")).json.items[0];
  assert.ok(list.companyMemberships.every((m: any) => !["Northwind Outdoor Gear", "Greenleaf SaaS"].includes(m.company.name)));
});

test("review#S5: login ?next= rejects off-site redirects", async () => {
  for (const next of ["//evil.example", "/\\evil.example", "/\r\n/evil.example", "https://evil.example"]) {
    const html = await (await fetch(`${BASE}/login?next=${encodeURIComponent(next)}`)).text();
    // The LoginForm's redirect target (serialized prop) must fall back to /dashboard.
    // (The raw URL itself legitimately appears in Next's router state, so we check the prop.)
    assert.ok(html.includes('\\"next\\":\\"/dashboard\\"'), `next=${next} was not replaced by /dashboard`);
  }
});

test("review#S6: managers only see integrations for their own companies", async () => {
  const nw = await companyByName("Northwind");
  // OAuth-managed providers (Google/Meta) can't be created through the generic credential form (Phase 4 guard).
  const oauthOnly = await admin.call("/api/v1/integrations", { body: { provider: "google_ads", companyId: nw.id, values: {} } });
  assert.equal(oauthOnly.status, 400, JSON.stringify(oauthOnly.json));
  const save = await admin.call("/api/v1/integrations", { body: { provider: "zoho_crm", companyId: nw.id, values: {} } });
  assert.equal(save.status, 200, JSON.stringify(save.json));
  const asPriya = JSON.stringify((await manager.call("/api/v1/integrations")).json.connections);
  assert.ok(!asPriya.includes(nw.id), "manager saw another company's connection");
  await admin.call(`/api/v1/integrations/${save.json.id}`, { method: "DELETE" });
});

test("review#S7: reviewer must be a manager of the company or an admin; members can't set one", async () => {
  const bs = await companyByName("Brightsmile");
  const d = (await manager.call(`/api/v1/lookup?companyId=${bs.id}`)).json;
  const daniel = (await admin.call("/api/v1/users?q=Daniel")).json.items[0]; // manager of other companies
  const bad = await manager.call("/api/v1/tasks", { body: { companyId: bs.id, title: "Reviewer probe", reviewerId: daniel.id } });
  assert.equal(bad.status, 400);
  const mine = await member.call("/api/v1/tasks", { body: { companyId: bs.id, projectId: (await member.call(`/api/v1/lookup?companyId=${bs.id}`)).json.projects[0].id, title: "Member reviewer probe", reviewerId: daniel.id } });
  assert.equal(mine.status, 200);
  assert.equal((await admin.call(`/api/v1/tasks/${mine.json.id}`)).json.reviewerId, null);
  await admin.call(`/api/v1/tasks/${mine.json.id}`, { method: "DELETE" });
  assert.ok(d.members.length > 0);
});

test("review#S8: only the company's own manager or an admin can change its team; bad ids → 400", async () => {
  const bs = await companyByName("Brightsmile");
  const nw = await companyByName("Northwind");
  assert.equal((await manager.call(`/api/v1/companies/${nw.id}/members`, { method: "PUT", body: { userIds: [] } })).status, 404);
  assert.equal((await manager.call(`/api/v1/companies/${bs.id}/members`, { method: "PUT", body: { userIds: ["does-not-exist"] } })).status, 400);
});

test("review#C3: invalid query params are ignored, not 500", async () => {
  for (const p of ["/api/v1/tasks?priority=abc&status=FOO", "/api/v1/projects?status=FOO", "/api/v1/users?role=FOO", "/api/v1/activity?from=abc&to=xyz"]) {
    assert.equal((await admin.call(p)).status, 200, p);
  }
  for (const p of ["/tasks?priority=abc&status=FOO", "/projects?status=FOO", "/users?role=FOO", "/activity?from=abc"]) {
    const html = await (await fetch(`${BASE}${p}`, { headers: { cookie: admin.cookie } })).text();
    assert.ok(!html.includes("Something went wrong"), p);
  }
});

test("review#C1/C9: calendar-day deadlines, date validation, partial updates keep other fields", async () => {
  const bs = await companyByName("Brightsmile");
  const today = new Date();
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const created = await manager.call("/api/v1/tasks", { body: { companyId: bs.id, title: "Due today probe", dueDate: ymd(today), estimatedHours: 3 } });
  assert.equal(created.status, 200);
  const id = created.json.id;
  // Due today is not overdue
  const overdue = (await manager.call(`/api/v1/tasks?view=overdue&q=Due%20today%20probe`)).json;
  assert.equal(overdue.total, 0);
  // Impossible date and deadline-before-start are rejected
  assert.equal((await manager.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { dueDate: "2026-02-31" } })).status, 422);
  assert.equal((await manager.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { startDate: "2099-01-10" } })).status, 400);
  // Logging hours then changing status must not wipe hours or estimate
  await manager.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { actualHours: 2.5 } });
  await manager.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status: "COMPLETED" } });
  await manager.call(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status: "IN_PROGRESS" } });
  const t = (await manager.call(`/api/v1/tasks/${id}`)).json;
  assert.equal(t.actualHours, 2.5);
  assert.equal(t.estimatedHours, 3);
  assert.ok(t.progress < 100, "reopened task should not stay at 100%");
  assert.equal(t.dueDate.slice(0, 10), ymd(today));
  await manager.call(`/api/v1/tasks/${id}`, { method: "DELETE" });
});

test("cron endpoint requires secret", async () => {
  const r = await fetch(`${BASE}/api/cron/run`, { method: "POST" });
  assert.equal(r.status, 401);
});
