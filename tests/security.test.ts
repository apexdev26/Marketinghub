/**
 * Phase 8 — security, API and role-permission tests against the running app (BASE_URL, default :3100) and the seeded
 * demo users. Routes and pages are discovered from the file system, so new endpoints are covered automatically:
 *  - every non-public API method rejects anonymous and forged-session requests and cross-origin mutations;
 *  - no endpoint answers 500 to a member probing it with unknown ids or a malformed body;
 *  - members can't read or change records of companies they don't belong to (IDOR) — real ids from the database;
 *  - no response leaks password hashes, session/OAuth tokens, 2FA secrets or provider keys;
 *  - every page renders (or redirects) for every role; admin-only pages refuse others;
 *  - security headers, 2FA sign-in (TOTP, replay, recovery codes, attempt limits, admin reset), session revocation
 *    and the shared (database) login lockout.
 * A temporary "ZZ" user is created for the 2FA tests and deleted afterwards.
 * Run: npx tsx --conditions=react-server --test tests/security.test.ts
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../lib/auth/password";
import { hotp, stepAt, totp } from "../lib/auth/totp";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
// Tests run against the separate test database (TEST_DATABASE_URL), like the :3101 test instance — never the demo data.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const db = new PrismaClient();
const BASE = process.env.BASE_URL ?? "http://localhost:3102"; // plain test instance (scripts/start-test-instance.mjs)
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

// ── helpers ──
type Res = { status: number; text: string; json: any; headers: Headers };
async function req(p: string, init: { method?: string; cookie?: string; body?: string; origin?: string | null; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.origin !== null) headers.origin = init.origin ?? BASE;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(`${BASE}${p}`, { method: init.method ?? "GET", headers, body: init.body, redirect: "manual" });
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json, headers: r.headers };
}
const cookieOf = (r: Response | Res) => r.headers.get("set-cookie")?.match(/mh_session=[^;]+/)?.[0] ?? "";
async function login(email: string, password = PASSWORD) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ email, password }) });
  const json = await r.json();
  return { status: r.status, json, cookie: cookieOf(r) };
}
async function session(email: string) {
  const l = await login(email);
  assert.equal(l.status, 200, `login ${email}: ${JSON.stringify(l.json)}`);
  assert.ok(l.cookie, `cookie for ${email}`);
  return l.cookie;
}

// ── route & page discovery ──
function walk(dir: string, file: string, out: string[] = []) {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) walk(p, file, out);
    else if (e === file) out.push(p);
  }
  return out;
}
const SAMPLE: Record<string, string> = { resource: "backlinks", kind: "ga4", action: "zzprobe", slug: "zzprobe" };
const fill = (tpl: string) => tpl.replace(/\[(\w+)\]/g, (_, k) => SAMPLE[k] ?? "zz-probe-id-0000");
const ROUTES = walk("app/api", "route.ts").map((f) => {
  const src = readFileSync(f, "utf8");
  const methods = [...src.matchAll(/^export (?:const|async function) (GET|POST|PATCH|PUT|DELETE)\b/gm)].map((m) => m[1]);
  const tpl = "/" + path.relative("app", path.dirname(f)).split(path.sep).join("/");
  return { tpl, url: fill(tpl), methods };
});
// Branding (name, footer, logo) is readable without signing in; changing it is tested in tests/branding.test.ts.
const PUBLIC = (u: string) => u === "/api/health" || u.startsWith("/api/cron/") || u.startsWith("/api/v1/auth/") || u.startsWith("/api/v1/branding");
const PRIVATE_ROUTES = ROUTES.filter((r) => !PUBLIC(r.tpl));
const PAGES = walk("app", "page.tsx")
  .map((f) => "/" + path.relative("app", path.dirname(f)).split(path.sep).filter((s) => !/^\(.*\)$/.test(s)).join("/"))
  .filter((p) => p !== "/");

let admin: string, priya: string, leo: string, mia: string;
const zz = { email: `zz-sec-${Date.now()}@marketinghub.test`, password: "ZzSecure-Pass-2026", id: "" };

before(async () => {
  [admin, priya, leo, mia] = await Promise.all([session("admin@marketinghub.test"), session("priya.manager@marketinghub.test"), session("leo@marketinghub.test"), session("mia@marketinghub.test")]);
  const u = await db.user.create({ data: { email: zz.email, fullName: "ZZ Security Test", passwordHash: await hashPassword(zz.password), role: "MEMBER", emailVerifiedAt: new Date() } });
  zz.id = u.id;
});

after(async () => {
  if (zz.id) await db.user.delete({ where: { id: zz.id } }).catch(() => {});
  await db.rateLimitBucket.deleteMany({ where: { OR: [{ key: { contains: zz.email } }, { key: { contains: zz.id || "none" } }] } }).catch(() => {});
  await db.$disconnect();
});

test(`inventory: ${ROUTES.length} API routes and ${PAGES.length} pages discovered`, () => {
  assert.ok(ROUTES.length > 70 && PAGES.length > 45);
  assert.ok(PRIVATE_ROUTES.every((r) => r.methods.length), "every route file exports at least one handler");
});

test("every private API method rejects anonymous requests (401)", async () => {
  const bad: string[] = [];
  for (const r of PRIVATE_ROUTES) for (const m of r.methods) {
    const res = await req(r.url, { method: m, body: m === "GET" ? undefined : "{}" });
    if (res.status !== 401) bad.push(`${m} ${r.tpl} → ${res.status}`);
  }
  assert.deepEqual(bad, []);
});

test("every private API method rejects a forged session cookie — each handler checks the session itself", async () => {
  const bad: string[] = [];
  for (const r of PRIVATE_ROUTES) for (const m of r.methods) {
    const res = await req(r.url, { method: m, cookie: "mh_session=forged-zz-token-not-a-session", body: m === "GET" ? undefined : "{}" });
    // OAuth callbacks are browser navigations: they send a signed-out user to the login page instead.
    const loginRedirect = r.tpl.endsWith("/callback") && res.status === 307 && /\/login$/.test(res.headers.get("location") ?? "");
    if (res.status !== 401 && !loginRedirect) bad.push(`${m} ${r.tpl} → ${res.status}`);
  }
  assert.deepEqual(bad, []);
});

test("cross-origin state changes are refused for every mutating endpoint (CSRF)", async () => {
  const bad: string[] = [];
  for (const r of ROUTES.filter((x) => !x.tpl.startsWith("/api/cron"))) for (const m of r.methods.filter((x) => x !== "GET")) {
    const res = await req(r.url, { method: m, cookie: mia, origin: "https://evil.example", body: "{}" });
    if (res.status !== 403) bad.push(`${m} ${r.tpl} → ${res.status}`);
  }
  assert.deepEqual(bad, []);
  assert.equal((await req("/api/v1/tasks", { method: "POST", cookie: mia, origin: "null", body: "{}" })).status, 403, "opaque origin");
});

test("no endpoint fails with 500 when a member probes it with unknown ids, bad JSON or wrong types", async () => {
  const bad: string[] = [];
  const skip = new Set(["/api/v1/auth/logout"]);
  for (const r of ROUTES.filter((x) => !skip.has(x.tpl) && !x.tpl.startsWith("/api/cron"))) for (const m of r.methods) {
    const bodies = m === "GET" ? [undefined] : ["{", '{"companyId":12,"title":["x"],"name":null,"ids":"x"}', JSON.stringify({ title: "x".repeat(100_000) })];
    for (const body of bodies) {
      const res = await req(r.url + (m === "GET" ? "?page=-1&pageSize=99999&companyId=zz&from=notadate&sort=__proto__" : ""), { method: m, cookie: mia, body });
      if (res.status >= 500) bad.push(`${m} ${r.tpl} (${body?.slice(0, 20)}) → ${res.status} ${res.text.slice(0, 120)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("members can't read or change other companies' records (IDOR with real ids)", async () => {
  const miaId = (await db.user.findUnique({ where: { email: "mia@marketinghub.test" } }))!.id;
  const mine = (await db.companyMember.findMany({ where: { userId: miaId }, select: { companyId: true } })).map((m) => m.companyId);
  const other = { companyId: { notIn: mine } };
  const pick = async (model: string, where: object = other) => ((await (db as any)[model].findFirst({ where, select: { id: true } }).catch(() => null)) as { id: string } | null)?.id;
  const targets: [string, string | undefined][] = [
    ["/api/v1/companies/:id", await pick("company", { id: { notIn: mine } })],
    ["/api/v1/companies/:id/websites", await pick("company", { id: { notIn: mine } })],
    ["/api/v1/projects/:id", await pick("project")],
    ["/api/v1/tasks/:id", await pick("task")],
    ["/api/v1/seo/backlinks/:id", await pick("backlink")],
    ["/api/v1/seo/keywords/:id", await pick("keyword")],
    ["/api/v1/seo/pages/:id", await pick("seoPage")],
    ["/api/v1/seo/citations/:id", await pick("citation")],
    ["/api/v1/seo/guest-posts/:id", await pick("guestPost")],
    ["/api/v1/audits/:id", await pick("seoAudit")],
    ["/api/v1/competitors/:id", await pick("competitor")],
    ["/api/v1/reports/:id", await pick("report")],
    ["/api/v1/ai/generations/:id", await pick("aiGeneration")],
    ["/api/v1/social/posts/:id", await pick("socialPost")],
    ["/api/v1/aeo/prompts/:id", await pick("aeoPrompt")],
    ["/api/v1/google/companies/:id", await pick("company", { id: { notIn: mine } })],
  ];
  const found = targets.filter(([, id]) => id) as [string, string][];
  assert.ok(found.length >= 8, `enough seeded records to probe (${found.length})`);
  const bad: string[] = [];
  for (const [tpl, id] of found) {
    const url = tpl.replace(":id", id);
    const g = await req(url, { cookie: mia });
    const emptyList = g.status === 200 && Array.isArray(g.json) && g.json.length === 0; // list endpoints filter to the caller's companies
    if (![403, 404].includes(g.status) && !emptyList) bad.push(`GET ${tpl} → ${g.status} ${g.text.slice(0, 80)}`);
    if (!tpl.endsWith("/websites") && !tpl.startsWith("/api/v1/google")) {
      for (const m of ["PATCH", "DELETE"]) {
        const w = await req(url, { method: m, cookie: mia, body: m === "PATCH" ? JSON.stringify({ title: "zz hijack", name: "zz hijack", status: "COMPLETED" }) : undefined });
        if (![403, 404, 405].includes(w.status)) bad.push(`${m} ${tpl} → ${w.status}`);
      }
    }
  }
  assert.deepEqual(bad, []);
  // Upload endpoints on a real record answer 400 (not 500) to a non-multipart body.
  const anyTask = (await db.task.findFirst({ select: { id: true } }))!.id;
  assert.equal((await req(`/api/v1/tasks/${anyTask}/attachments`, { method: "POST", cookie: admin, body: "{}" })).status, 400);
  // Filters can't widen scope either.
  const foreign = targets[0][1]!;
  for (const p of ["/api/v1/tasks", "/api/v1/projects", "/api/v1/seo/backlinks", "/api/v1/competitors", "/api/v1/reports", "/api/v1/social/posts"]) {
    const r = await req(`${p}?companyId=${foreign}`, { cookie: mia });
    const items = r.json?.items ?? (Array.isArray(r.json) ? r.json : []);
    assert.ok([403, 404].includes(r.status) || items.every((x: any) => !x.companyId || mine.includes(x.companyId)), `${p}?companyId= foreign → ${r.status}`);
  }
});

test("no response leaks secrets (password hashes, tokens, 2FA secrets, provider keys)", async () => {
  const PATTERNS = [/passwordHash/, /tokenHash/, /twoFactorSecret/, /twoFactorRecovery/, /refreshToken"\s*:\s*"/, /accessToken"\s*:\s*"/, /"secret"\s*:\s*"/, /\$2[aby]\$\d\d\$/, /mock-(anthropic|openai|gemini|pplx|dfs-pass|meta-secret|secret)/, /"[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]{22}==\.[A-Za-z0-9+/=]{4,}"/ /* AES-GCM payload */];
  const leaks: string[] = [];
  for (const cookie of [admin, priya, leo]) {
    for (const r of PRIVATE_ROUTES.filter((x) => x.methods.includes("GET") && !x.tpl.includes("["))) {
      if (r.tpl.startsWith("/api/v1/oauth")) continue;
      const res = await req(r.url, { cookie });
      for (const p of PATTERNS) if (p.test(res.text)) leaks.push(`${r.tpl}: ${p}`);
    }
  }
  // Detail endpoints that embed users / connections.
  const someUser = (await db.user.findFirst({ select: { id: true } }))!.id;
  for (const u of [`/api/v1/users/${someUser}`, "/api/v1/me", "/api/v1/me/security", "/api/v1/integrations", "/api/v1/system"]) {
    const res = await req(u, { cookie: admin });
    for (const p of PATTERNS) if (p.test(res.text)) leaks.push(`${u}: ${p}`);
  }
  assert.deepEqual(leaks, []);
});

test("every page renders or redirects for every role; admin-only pages refuse others", async () => {
  const bad: string[] = [];
  for (const [who, cookie] of [["admin", admin], ["manager", priya], ["member", leo], ["member2", mia]] as const) {
    for (const p of PAGES) {
      const url = fill(p);
      const r = await req(url, { cookie, origin: null });
      const auth = p.startsWith("/login") || p.startsWith("/forgot") || p.startsWith("/reset") || p.startsWith("/verify");
      if (r.status >= 500 || (!auth && ![200, 307, 308, 404].includes(r.status))) bad.push(`${who} ${url} → ${r.status}`);
    }
  }
  assert.deepEqual(bad, []);
  for (const [cookie, path_] of [[leo, "/settings/system"], [priya, "/settings/system"], [leo, "/reports/schedules"], [leo, "/settings/integrations"]] as const) {
    const r = await req(path_, { cookie, origin: null });
    assert.ok(r.status === 307 || r.status === 404 || !/Production readiness|Scheduled jobs|Connect Google/.test(r.text), `${path_} must not render for this role (${r.status})`);
  }
  assert.equal((await req("/api/v1/system", { cookie: priya })).status, 403);
  assert.equal((await req("/api/v1/system?job=cleanup", { method: "POST", cookie: leo, body: "{}" })).status, 403);
  const anon = await req("/dashboard", { origin: null });
  assert.equal(anon.status, 307);
  assert.match(anon.headers.get("location")!, /\/login\?next=%2Fdashboard/);
});

test("security headers on pages and API responses", async () => {
  for (const p of ["/login", "/api/health"]) {
    const h = (await req(p, { origin: null })).headers;
    assert.equal(h.get("x-frame-options"), "DENY");
    assert.equal(h.get("x-content-type-options"), "nosniff");
    assert.match(h.get("content-security-policy") ?? "", /frame-ancestors 'none'.*object-src 'none'|object-src 'none'/);
    assert.match(h.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.match(h.get("strict-transport-security") ?? "", /max-age=31536000/);
    assert.equal(h.get("x-powered-by"), null);
  }
  const health = await req("/api/health", { origin: null });
  assert.deepEqual([health.status, health.json.status, health.json.db], [200, "ok", "ok"]);
  assert.ok(!/user|company|secret/i.test(Object.keys(health.json).join(",")), "health exposes nothing sensitive");
});

test("two-factor sign-in: setup, TOTP, replay protection, recovery codes, attempt limit, admin reset", async () => {
  const c1 = (await login(zz.email, zz.password)).cookie;
  const c2 = (await login(zz.email, zz.password)).cookie;
  assert.ok(c1 && c2);
  assert.equal((await req("/api/v1/me/security?action=2fa-setup", { method: "POST", cookie: c1, body: JSON.stringify({ password: "wrong" }) })).status, 400, "password confirmation");
  const setup = await req("/api/v1/me/security?action=2fa-setup", { method: "POST", cookie: c1, body: JSON.stringify({ password: zz.password }) });
  assert.equal(setup.status, 200, setup.text);
  const secret: string = setup.json.secret;
  assert.match(setup.json.otpauthUrl, /^otpauth:\/\/totp\/[^:]+:.+\?secret=[A-Z2-7]+&issuer=[^&]+/, "issuer = the product name from Branding");
  assert.match(setup.json.qrSvg, /^<svg/);
  const stored = (await db.user.findUnique({ where: { id: zz.id } }))!;
  assert.ok(stored.twoFactorSecret && !stored.twoFactorSecret.includes(secret), "secret stored encrypted");
  assert.equal(stored.twoFactorEnabled, false, "not active until confirmed");
  assert.equal((await req("/api/v1/me/security?action=2fa-enable", { method: "POST", cookie: c1, body: JSON.stringify({ code: "000000" }) })).status, 400);
  const en = await req("/api/v1/me/security?action=2fa-enable", { method: "POST", cookie: c1, body: JSON.stringify({ code: totp(secret) }) });
  assert.equal(en.status, 200, en.text);
  const codes: string[] = en.json.recoveryCodes;
  assert.equal(codes.length, 10);
  assert.ok(!(await db.user.findUnique({ where: { id: zz.id } }))!.twoFactorRecovery.some((h) => codes.includes(h)), "recovery codes stored hashed");
  assert.equal((await req("/api/v1/me", { cookie: c2 })).status, 401, "other sessions signed out when 2FA turns on");
  assert.equal((await req("/api/v1/me", { cookie: c1 })).status, 200, "this session kept");

  // Password alone no longer signs in.
  const l = await login(zz.email, zz.password);
  assert.deepEqual([l.status, l.json.twoFactor, !!l.json.ticket, l.cookie], [200, true, true, ""]);
  assert.equal((await req("/api/v1/me", { cookie: `mh_session=${l.json.ticket}` })).status, 401, "the ticket is not a session");
  const bad = await req("/api/v1/auth/login/2fa", { method: "POST", body: JSON.stringify({ ticket: l.json.ticket, code: "123456" === totp(secret) ? "654321" : "123456" }) });
  assert.equal(bad.status, 401);
  // The code used to enable is already spent (replay); use the next time step's code.
  const next = hotp(secret, stepAt() + 1);
  const ok = await fetch(`${BASE}/api/v1/auth/login/2fa`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ ticket: l.json.ticket, code: next }) });
  assert.equal(ok.status, 200, await ok.clone().text());
  const c3 = cookieOf(ok);
  assert.equal((await req("/api/v1/me", { cookie: c3 })).status, 200);
  assert.equal((await req("/api/v1/auth/login/2fa", { method: "POST", body: JSON.stringify({ ticket: l.json.ticket, code: next }) })).status, 401, "ticket is single-use");
  const l2 = await login(zz.email, zz.password);
  assert.equal((await req("/api/v1/auth/login/2fa", { method: "POST", body: JSON.stringify({ ticket: l2.json.ticket, code: next }) })).status, 401, "a code can't be replayed");
  // Recovery code: works once.
  const rc = await req("/api/v1/auth/login/2fa", { method: "POST", body: JSON.stringify({ ticket: l2.json.ticket, code: codes[0].toUpperCase() }) });
  assert.equal(rc.status, 200, rc.text);
  assert.equal(rc.json.recoveryCodesLeft, 9);
  const l3 = await login(zz.email, zz.password);
  assert.equal((await req("/api/v1/auth/login/2fa", { method: "POST", body: JSON.stringify({ ticket: l3.json.ticket, code: codes[0] }) })).status, 401, "recovery code used up");
  // Attempt limit per account (8 per 15 min, shared across instances).
  let limited = false;
  for (let i = 0; i < 10 && !limited; i++) limited = (await req("/api/v1/auth/login/2fa", { method: "POST", body: JSON.stringify({ ticket: l3.json.ticket, code: "000001" }) })).status === 429;
  assert.ok(limited, "guessing codes is rate-limited");
  assert.ok(await db.rateLimitBucket.findUnique({ where: { key: `2fa-login:${zz.id}` } }), "limit stored in the database");

  // Sessions: list, revoke one.
  const sec = await req("/api/v1/me/security", { cookie: c1 });
  assert.equal(sec.json.twoFactor.enabled, true);
  assert.equal(sec.json.twoFactor.recoveryCodesLeft, 9);
  const other = sec.json.sessions.find((s: any) => !s.current);
  assert.ok(sec.json.sessions.some((s: any) => s.current) && other);
  assert.equal((await req("/api/v1/me/security?action=revoke", { method: "POST", cookie: c1, body: JSON.stringify({ sessionId: other.id }) })).status, 200);
  assert.equal((await req("/api/v1/me/security?action=revoke", { method: "POST", cookie: leo, body: JSON.stringify({ sessionId: sec.json.sessions[0].id }) })).status, 404, "can't revoke someone else's session");

  // Admin reset (lost phone): only Super Admins.
  assert.equal((await req(`/api/v1/users/${zz.id}?action=reset-2fa`, { method: "POST", cookie: priya, body: "{}" })).status, 403);
  assert.equal((await req(`/api/v1/users/${zz.id}?action=reset-2fa`, { method: "POST", cookie: admin, body: "{}" })).status, 200);
  assert.equal((await req("/api/v1/me", { cookie: c1 })).status, 401, "reset signs the user out everywhere");
  await db.rateLimitBucket.deleteMany({ where: { key: `2fa-login:${zz.id}` } });
  const plain = await login(zz.email, zz.password);
  assert.deepEqual([plain.status, plain.json.twoFactor], [200, undefined], "password-only again after reset");
  assert.ok(await db.activityLog.findFirst({ where: { action: "auth.2fa_admin_reset", entityId: zz.id } }), "audited");
});

test("without a trusted proxy, failed logins from many accounts can't lock everyone out (no shared per-IP bucket)", async () => {
  // 52 failures across different (unknown) accounts: more than the per-IP limit of 50, if a shared bucket existed.
  const stamp = Date.now();
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "login:ip:" } } }); // leftovers from older versions
  await Promise.all(Array.from({ length: 52 }, (_, i) => login(`zz-ip-${stamp}-${i}@marketinghub.test`, "Wrong-password-1")));
  assert.equal((await login(zz.email, zz.password)).status, 200, "a real user can still sign in");
  assert.equal(await db.rateLimitBucket.count({ where: { key: { startsWith: "login:ip:" } } }), 0, "no per-IP bucket without TRUST_PROXY");
  await db.rateLimitBucket.deleteMany({ where: { key: { contains: `zz-ip-${stamp}` } } });
});

test("parallel password guesses can't exceed the per-account limit", async () => {
  const results = await Promise.all(Array.from({ length: 16 }, () => login(zz.email, "Wrong-password-2")));
  assert.equal(results.filter((r) => r.status === 401).length, 10, "only 10 attempts are checked, however many arrive at once");
  assert.equal(results.filter((r) => r.status === 429).length, 6);
  await db.rateLimitBucket.delete({ where: { key: `login:acct:${zz.email}` } });
});

test("login lockout is shared (database) and survives across requests; generic errors", async () => {
  const wrong = await login(zz.email, "Wrong-password-1");
  const unknown = await login(`nobody-${Date.now()}@marketinghub.test`, "Wrong-password-1");
  assert.deepEqual([wrong.status, wrong.json.error], [unknown.status, unknown.json.error], "same answer for unknown accounts");
  for (let i = 0; i < 10; i++) await login(zz.email, "Wrong-password-1");
  const blocked = await login(zz.email, zz.password);
  assert.equal(blocked.status, 429, "locked even with the right password");
  const b = await db.rateLimitBucket.findUnique({ where: { key: `login:acct:${zz.email}` } });
  assert.ok(b && b.count >= 10 && b.resetAt > new Date());
  await db.rateLimitBucket.delete({ where: { key: `login:acct:${zz.email}` } });
  assert.equal((await login(zz.email, zz.password)).status, 200);
});
