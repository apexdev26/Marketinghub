/**
 * Phase 2 — SEO workspace tests (run against a running app with seed + SEO seed data).
 * Some tests reach the public internet (example.com) for live crawl/analysis; set SKIP_NETWORK=1 to skip them.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3102"; // plain test instance (scripts/start-test-instance.mjs)
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";
const NET = process.env.SKIP_NETWORK !== "1";

type Client = { cookie: string; call: (path: string, init?: { method?: string; body?: unknown; form?: FormData }) => Promise<{ status: number; json: any; text: string }> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return {
    cookie,
    call: async (path, init = {}) => {
      const res = await fetch(`${BASE}${path}`, {
        method: init.method ?? (init.body || init.form ? "POST" : "GET"),
        headers: { cookie, ...(init.body ? { "Content-Type": "application/json" } : {}) },
        body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined),
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text };
    },
  };
}

let admin: Client, manager: Client, leo: Client, mia: Client;
let brightsmile: any, northwind: any;
const cleanup: (() => Promise<unknown>)[] = [];

before(async () => {
  [admin, manager, leo, mia] = await Promise.all([login("admin@marketinghub.test"), login("priya.manager@marketinghub.test"), login("leo@marketinghub.test"), login("mia@marketinghub.test")]);
  brightsmile = (await admin.call("/api/v1/companies?q=Brightsmile")).json.items[0];
  northwind = (await admin.call("/api/v1/companies?q=Northwind")).json.items[0];
});
after(async () => {
  for (const c of cleanup.reverse()) await c().catch(() => {});
});

test("SEO lists are scoped per company and return status counts", async () => {
  for (const r of ["keywords", "backlinks", "guest-posts", "citations", "pages"]) {
    const res = await leo.call(`/api/v1/seo/${r}?pageSize=100`);
    assert.equal(res.status, 200, r);
    assert.ok(res.json.items.length > 0, `${r} has data`);
    assert.ok(res.json.items.every((x: any) => ["Brightsmile Dental", "Apex Legal Partners"].includes(x.company.name)), `${r} leaked another company`);
    assert.equal(typeof res.json.statusCounts, "object");
  }
  // explicit foreign companyId is rejected
  assert.equal((await leo.call(`/api/v1/seo/backlinks?companyId=${northwind.id}`)).status, 404);
  // global publisher database visible to all
  assert.ok((await mia.call("/api/v1/seo/guest-sites")).json.total >= 6);
});

test("unknown module → 404; invalid enum filters ignored", async () => {
  assert.equal((await admin.call("/api/v1/seo/nope")).status, 404);
  assert.equal((await admin.call("/api/v1/seo/backlinks?status=FOO&linkType=BAR")).status, 200);
});

test("backlink CRUD: validation, derived referring domain, status dates, duplicate protection", async () => {
  const bad = await manager.call("/api/v1/seo/backlinks", { body: { companyId: brightsmile.id, sourceUrl: "not a url", destinationUrl: "" } });
  assert.equal(bad.status, 422);
  const body = { companyId: brightsmile.id, sourceUrl: "https://www.Partner-Blog.example/post-1", destinationUrl: "https://brightsmile.example/services", anchorText: "dentist", status: "OUTREACH_SENT", linkType: "dofollow" };
  const c = await manager.call("/api/v1/seo/backlinks", { body });
  assert.equal(c.status, 200, c.text);
  cleanup.push(() => admin.call(`/api/v1/seo/backlinks/${c.json.id}`, { method: "DELETE" }));
  assert.equal(c.json.refDomain, "partner-blog.example");
  assert.equal(c.json.linkType, "DOFOLLOW");
  const dup = await manager.call("/api/v1/seo/backlinks", { body });
  assert.equal(dup.status, 400);
  const up = await manager.call(`/api/v1/seo/backlinks/${c.json.id}`, { method: "PATCH", body: { status: "PUBLISHED" } });
  assert.equal(up.status, 200);
  assert.ok(up.json.publishedAt, "publishedAt auto-set");
  // cross-company project/website references rejected
  const nwSite = (await admin.call(`/api/v1/companies/${northwind.id}/websites`)).json[0];
  assert.equal((await manager.call(`/api/v1/seo/backlinks/${c.json.id}`, { method: "PATCH", body: { websiteId: nwSite.id } })).status, 400);
  // audit log entry
  assert.ok((await admin.call(`/api/v1/activity?q=partner-blog`)).json.items.length >= 1);
});

test("members: work only on own/unassigned records, cannot assign others, cannot delete", async () => {
  const list = (await leo.call("/api/v1/seo/citations?pageSize=100")).json.items;
  const others = list.find((x: any) => x.assigneeId && x.assigneeId !== list.find((y: any) => y.assignee?.fullName === "Leo Martins")?.assigneeId && x.assignee?.fullName !== "Leo Martins");
  if (others) assert.equal((await leo.call(`/api/v1/seo/citations/${others.id}`, { method: "PATCH", body: { notes: "x" } })).status, 403);
  const mine = await leo.call("/api/v1/seo/citations", { body: { companyId: brightsmile.id, directory: "Test Directory Leo" } });
  assert.equal(mine.status, 200, mine.text);
  cleanup.push(() => admin.call(`/api/v1/seo/citations/${mine.json.id}`, { method: "DELETE" }));
  const rohan = (await admin.call("/api/v1/users?q=Rohan")).json.items[0];
  assert.equal((await leo.call(`/api/v1/seo/citations/${mine.json.id}`, { method: "PATCH", body: { assigneeId: rohan.id } })).status, 403);
  assert.equal((await leo.call(`/api/v1/seo/citations/${mine.json.id}`, { method: "PATCH", body: { status: "SUBMITTED" } })).status, 200);
  assert.equal((await leo.call(`/api/v1/seo/citations/${mine.json.id}`, { method: "DELETE" })).status, 403);
  // another company's member can't see it
  assert.equal((await mia.call(`/api/v1/seo/citations/${mine.json.id}`)).status, 404);
});

test("CSV import: dry-run preview, header aliases, references by name/email, upsert on re-import", async () => {
  const csv = [
    "Keyword,Search Volume,KD,Intent,Status,Assignee,Project",
    `"zz import test one","1,200",35,commercial,approved,leo@marketinghub.test,`,
    `"zz import test two",90,12,Informational,RESEARCH_PENDING,,`,
    `"",,,,,,`,
    `"zz bad row",abc,500,,,nobody@x.test,`,
  ].join("\n");
  const mk = (dry: boolean) => {
    const fd = new FormData();
    fd.append("file", new File([csv], "kw.csv", { type: "text/csv" }));
    fd.append("companyId", brightsmile.id);
    if (dry) fd.append("dryRun", "1");
    return fd;
  };
  const dry = await manager.call("/api/v1/seo/keywords/import", { form: mk(true) });
  assert.equal(dry.status, 200, dry.text);
  assert.equal(dry.json.created, 2);
  assert.equal(dry.json.failed, 1);
  assert.equal(dry.json.mapped.KD, "difficulty");
  assert.equal((await manager.call("/api/v1/seo/keywords?q=zz%20import")).json.total, 0, "dry run must not write");
  const real = await manager.call("/api/v1/seo/keywords/import", { form: mk(false) });
  assert.equal(real.json.created, 2);
  const rows = (await manager.call("/api/v1/seo/keywords?q=zz%20import")).json.items;
  const one = rows.find((r: any) => r.keyword === "zz import test one");
  assert.equal(one.searchVolume, 1200);
  assert.equal(one.status, "APPROVED");
  assert.equal(one.intent, "Commercial");
  assert.equal(one.assignee.fullName, "Leo Martins");
  assert.equal(one.source, "MANUAL");
  const again = await manager.call("/api/v1/seo/keywords/import", { form: mk(false) });
  assert.equal(again.json.updated, 2, "re-import updates instead of duplicating");
  for (const r of rows) cleanup.push(() => admin.call(`/api/v1/seo/keywords/${r.id}`, { method: "DELETE" }));
});

test("import rejects files missing required columns, and members can't import rows for others", async () => {
  const fd = new FormData();
  fd.append("file", new File(["Anchor,Status\nfoo,PUBLISHED"], "b.csv", { type: "text/csv" }));
  fd.append("companyId", brightsmile.id);
  const r = await manager.call("/api/v1/seo/backlinks/import", { form: fd });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Source URL/);
  const fd2 = new FormData();
  fd2.append("file", new File([`Directory,Assigned to\nZZ Dir,rohan@marketinghub.test`], "c.csv", { type: "text/csv" }));
  fd2.append("companyId", brightsmile.id);
  fd2.append("dryRun", "1");
  const m = await leo.call("/api/v1/seo/citations/import", { form: fd2 });
  assert.equal(m.json.failed, 1);
});

test("empty optional form values fall back to defaults instead of failing", async () => {
  const k = await manager.call("/api/v1/seo/keywords", { body: { companyId: brightsmile.id, keyword: "zz empty defaults", location: "", language: "", status: "", intent: "" } });
  assert.equal(k.status, 200, k.text);
  assert.equal(k.json.language, "en");
  assert.equal(k.json.status, "RESEARCH_PENDING");
  assert.equal(k.json.location, "United Kingdom", "defaults to company target country");
  cleanup.push(() => admin.call(`/api/v1/seo/keywords/${k.json.id}`, { method: "DELETE" }));
  const s = await manager.call("/api/v1/seo/guest-sites", { body: { domain: "https://www.ZZ-site.example/write-for-us", isActive: "" } });
  assert.equal(s.status, 200, s.text);
  assert.equal(s.json.domain, "zz-site.example");
  assert.equal(s.json.isActive, true);
  cleanup.push(() => admin.call(`/api/v1/seo/guest-sites/${s.json.id}`, { method: "DELETE" }));
});

test("exports (CSV/XLSX) respect scope", async () => {
  const res = await fetch(`${BASE}/api/v1/seo/backlinks?format=csv`, { headers: { cookie: leo.cookie } });
  const csv = await res.text();
  assert.ok(csv.includes("Source URL"));
  assert.ok(!csv.includes("Northwind"));
  const x = await fetch(`${BASE}/api/v1/seo/keywords?format=xlsx`, { headers: { cookie: admin.cookie } });
  assert.equal(x.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
});

test("keywords: manual rank recording updates current/previous/best and history", async () => {
  const k = (await manager.call(`/api/v1/seo/keywords?companyId=${brightsmile.id}&pageSize=1`)).json.items[0];
  const r = await manager.call(`/api/v1/seo/keywords/${k.id}/rankings`, { body: { position: 4, date: new Date().toISOString().slice(0, 10) } });
  assert.equal(r.status, 200, r.text);
  const after = (await manager.call(`/api/v1/seo/keywords/${k.id}`)).json;
  assert.equal(after.currentPosition, 4);
  assert.equal(after.rankSource, "MANUAL");
  const hist = (await manager.call(`/api/v1/seo/keywords/${k.id}/rankings`)).json;
  assert.ok(hist.some((h: any) => h.position === 4 && h.source === "MANUAL"));
});

test("provider-backed actions fail clearly when the provider isn't configured (no fabricated data)", async () => {
  const k = (await manager.call(`/api/v1/seo/keywords?companyId=${brightsmile.id}&pageSize=2`)).json.items;
  const r = await manager.call("/api/v1/seo/keywords/bulk/enrich", { body: { ids: k.map((x: any) => x.id) } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /DataForSEO is not configured/);
  const s = await manager.call(`/api/v1/seo/keywords/bulk/suggest?companyId=${brightsmile.id}&seed=dentist`);
  assert.equal(s.status, 400);
});

test("page checklist toggles and moves page into progress", async () => {
  const p = (await manager.call(`/api/v1/seo/pages?companyId=${brightsmile.id}&status=NOT_STARTED&pageSize=1`)).json.items[0];
  const r = await manager.call(`/api/v1/seo/pages/${p.id}/checklist`, { body: { items: [{ key: "title", done: true }] } });
  assert.equal(r.status, 200, r.text);
  const after = (await manager.call(`/api/v1/seo/pages/${p.id}`)).json;
  assert.equal(after.status, "IN_PROGRESS");
  assert.ok(after.checklist.find((c: any) => c.key === "title").done);
  await manager.call(`/api/v1/seo/pages/${p.id}/checklist`, { body: { items: [{ key: "title", done: false }] } });
  await manager.call(`/api/v1/seo/pages/${p.id}`, { method: "PATCH", body: { status: "NOT_STARTED" } });
});

test("SSRF protection: audits/verification never fetch private or loopback addresses", async () => {
  const w = await admin.call(`/api/v1/companies/${brightsmile.id}/websites`, { body: { name: "ZZ internal", url: "http://127.0.0.1:5433" } });
  assert.equal(w.status, 200, w.text);
  cleanup.push(() => admin.call(`/api/v1/websites/${w.json.id}`, { method: "DELETE" }));
  const a = await admin.call("/api/v1/audits", { body: { websiteId: w.json.id, maxPages: 1 } });
  assert.equal(a.status, 200, a.text);
  let audit;
  for (let i = 0; i < 20; i++) {
    audit = (await admin.call(`/api/v1/audits/${a.json.id}`)).json.audit;
    if (["COMPLETED", "FAILED"].includes(audit.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.equal(audit.status, "FAILED");
  assert.match(audit.error, /Blocked|private/i);
  const b = await manager.call("/api/v1/seo/backlinks", { body: { companyId: brightsmile.id, sourceUrl: "http://169.254.169.254/latest/meta-data", destinationUrl: "https://brightsmile.example/" } });
  cleanup.push(() => admin.call(`/api/v1/seo/backlinks/${b.json.id}`, { method: "DELETE" }));
  const v = await manager.call(`/api/v1/seo/backlinks/${b.json.id}/verify`, { body: {} });
  assert.equal(v.json.check.result, "ERROR");
  assert.match(v.json.check.anchor, /private|reserved/i);
});

// ── Regression tests from the Phase 2 security review ──

test("review2#1: IPv4-mapped / compat IPv6 forms of loopback are blocked", async () => {
  const site = (await admin.call(`/api/v1/companies/${brightsmile.id}/websites`)).json[0];
  for (const url of ["http://[::ffff:127.0.0.1]:3100/login", "http://[::ffff:7f00:1]:3100/login", "http://[64:ff9b::7f00:1]/"]) {
    const p = await manager.call("/api/v1/seo/pages", { body: { websiteId: site.id, url } });
    assert.equal(p.status, 200, p.text);
    cleanup.push(() => admin.call(`/api/v1/seo/pages/${p.json.id}`, { method: "DELETE" }));
    const an = await manager.call(`/api/v1/seo/pages/${p.json.id}/analyze`, { body: {} });
    assert.equal(an.status, 400, `${url} was fetched: ${an.text.slice(0, 120)}`);
    assert.doesNotMatch(an.text, /Sign in/);
  }
});

test("review2#3: page workspace never shows another company's keywords", async () => {
  const site = (await admin.call(`/api/v1/companies/${brightsmile.id}/websites`)).json[0];
  const greenleafKw = (await admin.call("/api/v1/seo/keywords?q=b2b&pageSize=1")).json.items[0];
  assert.ok(greenleafKw?.targetUrl, "seeded Greenleaf keyword with a target URL");
  const p = await manager.call("/api/v1/seo/pages", { body: { websiteId: site.id, url: greenleafKw.targetUrl } });
  assert.equal(p.status, 200, p.text);
  cleanup.push(() => admin.call(`/api/v1/seo/pages/${p.json.id}`, { method: "DELETE" }));
  const html = await (await fetch(`${BASE}/seo/pages/${p.json.id}`, { headers: { cookie: manager.cookie } })).text();
  assert.ok(!html.includes(greenleafKw.keyword), "leaked Greenleaf keyword");
});

test("review2#4: import rejects default website/project from another company or unassigned project", async () => {
  const nwSite = (await admin.call(`/api/v1/companies/${northwind.id}/websites`)).json[0];
  const fd = new FormData();
  fd.append("file", new File(["Keyword\nzz cross tenant"], "k.csv", { type: "text/csv" }));
  fd.append("companyId", brightsmile.id);
  fd.append("websiteId", nwSite.id);
  const r = await leo.call("/api/v1/seo/keywords/import", { form: fd });
  assert.equal(r.status, 400);
  assert.equal((await admin.call("/api/v1/seo/keywords?q=zz%20cross%20tenant")).json.total, 0);
});

test("review2#7: members can't record ranks / analyse records assigned to someone else", async () => {
  const leoId = (await admin.call("/api/v1/users?q=Leo")).json.items[0].id;
  const other = (await leo.call(`/api/v1/seo/keywords?companyId=${brightsmile.id}&pageSize=100`)).json.items.find((k: any) => k.assigneeId && k.assigneeId !== leoId);
  assert.ok(other, "seed has a keyword assigned to someone else");
  assert.equal((await leo.call(`/api/v1/seo/keywords/${other.id}/rankings`, { body: { position: 1 } })).status, 403);
  assert.equal((await leo.call("/api/v1/seo/keywords/bulk/check-ranks", { body: { ids: [other.id] } })).status, 403);
});

test("review2#8: javascript: and other non-http URLs are rejected; guest-site list has no cross-company counts", async () => {
  const r = await manager.call("/api/v1/seo/backlinks", { body: { companyId: brightsmile.id, sourceUrl: "javascript:alert(1)", destinationUrl: "https://brightsmile.example/" } });
  assert.equal(r.status, 422);
  const r2 = await manager.call("/api/v1/seo/citations", { body: { companyId: brightsmile.id, directory: "ZZ js", listingUrl: "javascript:alert(1)" } });
  assert.equal(r2.status, 422);
  const sites = (await leo.call("/api/v1/seo/guest-sites?pageSize=5")).json.items;
  assert.ok(sites.every((s: any) => s._count === undefined));
});

// ── Regression tests from the Phase 2 correctness review ──

test("review2c: import handles labels, numbers, Excel dates, true row numbers and in-file duplicates", async () => {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("x");
  ws.addRow(["Source URL", "Destination URL", "Link type", "Authority", "Cost", "Campaign", "Submission date"]);
  ws.addRow(["https://zz-a.example/p", "https://brightsmile.example/", "Do follow", "45%", "2,50", "Guest post", new Date(Date.UTC(2026, 10, 20))]);
  ws.addRow([]); // blank line → next data row is spreadsheet row 4
  ws.addRow(["https://zz-b.example/p", "https://brightsmile.example/", "nofollow", "abc", "", "Outreach", ""]);
  ws.addRow(["https://zz-a.example/p", "https://brightsmile.example/", "dofollow", "50", "", "", ""]); // same key as row 2
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const mk = (dry: boolean) => {
    const fd = new FormData();
    fd.append("file", new File([buf], "b.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    fd.append("companyId", brightsmile.id);
    if (dry) fd.append("dryRun", "1");
    return fd;
  };
  const dry = (await manager.call("/api/v1/seo/backlinks/import", { form: mk(true) })).json;
  assert.equal(dry.created, 1, JSON.stringify(dry));
  assert.equal(dry.updated, 1, "duplicate key within the file counts as an update in the preview");
  assert.equal(dry.failed, 1);
  assert.equal(dry.errors[0].row, 4, "error points at the real spreadsheet row");
  assert.match(dry.errors[0].message, /Authority.*must be a number/);
  const real = (await manager.call("/api/v1/seo/backlinks/import", { form: mk(false) })).json;
  assert.equal(real.created, 1);
  const rec = (await manager.call("/api/v1/seo/backlinks?q=zz-a.example")).json.items[0];
  cleanup.push(() => admin.call(`/api/v1/seo/backlinks/${rec.id}`, { method: "DELETE" }));
  assert.equal(rec.linkType, "DOFOLLOW");
  assert.equal(rec.authority, 50, "second row updated the first");
  assert.equal(Number(rec.cost), 2.5);
  assert.equal(rec.campaignType, "Guest post");
  assert.equal(rec.submittedAt.slice(0, 10), "2026-11-20");
});

test("review2c: keywords without a website can't be duplicated (form, add-many, import)", async () => {
  const body = { companyId: brightsmile.id, keyword: "zz no website dup" };
  const a = await manager.call("/api/v1/seo/keywords", { body });
  assert.equal(a.status, 200, a.text);
  cleanup.push(() => admin.call(`/api/v1/seo/keywords/${a.json.id}`, { method: "DELETE" }));
  const b = await manager.call("/api/v1/seo/keywords", { body });
  assert.ok([400, 409].includes(b.status), `duplicate allowed: ${b.status}`);
});

test("review2c: rank current/previous/best are recomputed from history", async () => {
  const k = await manager.call("/api/v1/seo/keywords", { body: { companyId: brightsmile.id, keyword: "zz rank recompute" } });
  cleanup.push(() => admin.call(`/api/v1/seo/keywords/${k.json.id}`, { method: "DELETE" }));
  const d = (n: number) => {
    const x = new Date(Date.now() - n * 864e5);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  };
  const rank = (position: number | null, date: string) => manager.call(`/api/v1/seo/keywords/${k.json.id}/rankings`, { body: { position, date } });
  await rank(20, d(7));
  await rank(3, d(0));
  await rank(15, d(0)); // same-day correction
  let kw = (await manager.call(`/api/v1/seo/keywords/${k.json.id}`)).json;
  assert.equal(kw.currentPosition, 15);
  assert.equal(kw.previousPosition, 20);
  assert.equal(kw.bestPosition, 15, "corrected value 3 no longer exists in history");
  await rank(1, d(30)); // back-dated best
  kw = (await manager.call(`/api/v1/seo/keywords/${k.json.id}`)).json;
  assert.equal(kw.currentPosition, 15);
  assert.equal(kw.bestPosition, 1);
  assert.equal((await rank(5, d(-3))).status, 400, "future dates rejected");
});

test("review2c: search with NUL byte and companyId=all don't break the API", async () => {
  assert.equal((await admin.call("/api/v1/seo/keywords?q=%00")).status, 200);
  assert.equal((await admin.call("/api/v1/tasks?q=%00")).status, 200);
  assert.ok((await admin.call("/api/v1/seo/keywords?companyId=all")).json.total > 0);
});

test("members cannot start audits for other companies or change schedules", async () => {
  const nwSite = (await admin.call(`/api/v1/companies/${northwind.id}/websites`)).json[0];
  assert.equal((await leo.call("/api/v1/audits", { body: { websiteId: nwSite.id } })).status, 404);
  const bsSite = (await admin.call(`/api/v1/companies/${brightsmile.id}/websites`)).json[0];
  assert.equal((await leo.call(`/api/v1/websites/${bsSite.id}/audit-schedule`, { method: "PUT", body: { frequency: "WEEKLY" } })).status, 403);
});

test("live crawl + on-page analysis of a public site (example.com)", { skip: !NET }, async () => {
  const w = await admin.call(`/api/v1/companies/${brightsmile.id}/websites`, { body: { name: "ZZ example", url: "https://example.com/" } });
  assert.equal(w.status, 200, w.text);
  cleanup.push(() => admin.call(`/api/v1/websites/${w.json.id}`, { method: "DELETE" }));
  const a = await admin.call("/api/v1/audits", { body: { websiteId: w.json.id, maxPages: 3 } });
  let res: any;
  for (let i = 0; i < 120; i++) {
    res = (await admin.call(`/api/v1/audits/${a.json.id}`)).json;
    if (["COMPLETED", "FAILED"].includes(res.audit.status)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.equal(res.audit.status, "COMPLETED", res.audit.error);
  assert.ok(res.audit.pagesCrawled >= 1);
  assert.ok(typeof res.audit.score === "number");
  const types = res.byType.map((t: any) => t.type);
  assert.ok(types.includes("missing_meta_description"), `expected missing meta on example.com, got ${types}`);
  // add crawled pages to inventory, then analyse one live
  const imp = await admin.call(`/api/v1/audits/${a.json.id}/import-pages`, { body: {} });
  assert.ok(imp.json.created >= 1);
  const page = (await admin.call(`/api/v1/seo/pages?websiteId=${w.json.id}`)).json.items[0];
  const an = await admin.call(`/api/v1/seo/pages/${page.id}/analyze`, { body: {} });
  assert.equal(an.status, 200, an.text);
  assert.equal(an.json.title, "Example Domain");
  assert.ok(an.json.recommendations.some((r: any) => r.key === "meta" && r.severity === "error"));
  const csv = await fetch(`${BASE}/api/v1/audits/${a.json.id}/export?format=csv`, { headers: { cookie: admin.cookie } });
  assert.ok((await csv.text()).includes("How to fix"));
});
