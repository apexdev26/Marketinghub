/**
 * Branding (name, company, copyright, footer, logo — managed by Super Admins), invitation emails, Postmark and the SMTP
 * mail-service presets. Runs on the TEST instance (:3101, test database); emails are captured by scripts/mock-seo.mjs
 * (/__mail, /__postmark). Everything created is removed and branding is reset to its defaults afterwards.
 * Run: npx tsx --conditions=react-server --test tests/branding.test.ts
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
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
const PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";
const year = new Date().getFullYear();

type Res = { status: number; json: any; text: string; headers: Headers; bytes: Buffer };
type Client = { call: (p: string, init?: { method?: string; body?: unknown; form?: FormData }) => Promise<Res> };
async function login(email: string): Promise<Client> {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(r.status, 200, `login ${email}`);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  return { call: (p, init) => call(p, { ...init, cookie }) };
}
async function call(p: string, init: { method?: string; body?: unknown; form?: FormData; cookie?: string } = {}): Promise<Res> {
  const res = await fetch(`${BASE}${p}`, { method: init.method ?? (init.body || init.form ? "POST" : "GET"), redirect: "manual", headers: { origin: BASE, ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) }, body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString("utf8");
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers, bytes };
}
const get = (u: string) => fetch(u).then((r) => r.json());

/** A real (tiny, 1×1) PNG. */
function png() {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type: string, data: Buffer) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0]))), chunk("IEND", Buffer.alloc(0))]);
}
const file = (bytes: Buffer, name: string, type: string) => { const f = new FormData(); f.append("file", new Blob([new Uint8Array(bytes)], { type }), name); return f; };

let admin: Client, priya: Client, leo: Client;
const created: string[] = [];

before(async () => {
  await fetch(`${SEO}/__reset`);
  [admin, priya, leo] = await Promise.all([login("admin@marketinghub.test"), login("priya.manager@marketinghub.test"), login("leo@marketinghub.test")]);
  await admin.call("/api/v1/branding", { method: "PATCH", body: { reset: true } });
  await admin.call("/api/v1/branding/logo", { method: "DELETE" });
});

after(async () => {
  await admin.call("/api/v1/branding", { method: "PATCH", body: { reset: true } }).catch(() => {});
  await admin.call("/api/v1/branding/logo", { method: "DELETE" }).catch(() => {});
  await db.integration.deleteMany({ where: { provider: { in: ["postmark", "smtp"] }, companyId: null } }).catch(() => {});
  if (created.length) await db.user.deleteMany({ where: { id: { in: created } } }).catch(() => {});
  await db.$disconnect();
});

test("Branding defaults: Koda MarketingHub by Bright Koda; public read; shown on the sign-in page and in titles", async () => {
  const b = await call("/api/v1/branding");
  assert.equal(b.status, 200, "readable without signing in");
  assert.deepEqual([b.json.appName, b.json.companyName, b.json.copyrightText], ["Koda MarketingHub", "Bright Koda", "Bright Koda is a brand of Swing Capital LLC."]);
  assert.equal(b.json.footer, `© ${year} Bright Koda. Bright Koda is a brand of Swing Capital LLC.`);
  assert.equal(b.json.logoUrl, "/brand/bright-koda-logo.jpg");
  const logo = await fetch(`${BASE}/brand/bright-koda-logo.jpg`);
  assert.deepEqual([logo.status, logo.headers.get("content-type")], [200, "image/jpeg"], "default logo served publicly");
  const page = await call("/login");
  assert.match(page.text, /<title>[^<]*Koda MarketingHub<\/title>/);
  assert.ok(page.text.includes(`© ${year} Bright Koda. Bright Koda is a brand of Swing Capital LLC.`), "footer on the sign-in page");
  assert.ok(page.text.includes("/brand/bright-koda-logo.jpg"), "logo on the sign-in page");
});

test("Only Super Admins change branding; values are validated; changes show everywhere", async () => {
  assert.equal((await call("/api/v1/branding", { method: "PATCH", body: { appName: "Hacked" } })).status, 401);
  assert.equal((await priya.call("/api/v1/branding", { method: "PATCH", body: { appName: "Hacked" } })).status, 403);
  assert.equal((await leo.call("/api/v1/branding", { method: "PATCH", body: { appName: "Hacked" } })).status, 403);
  assert.equal((await admin.call("/api/v1/branding", { method: "PATCH", body: { appName: "<script>x</script>" } })).status, 422);
  assert.equal((await admin.call("/api/v1/branding", { method: "PATCH", body: { appName: "" } })).status, 422);
  const ok = await admin.call("/api/v1/branding", { method: "PATCH", body: { appName: "ZZ Brand Test", companyName: "ZZ Co", footerText: "© {year} {company}. ZZ legal line." } });
  assert.equal(ok.status, 200, ok.text);
  // Each server instance caches branding for up to 30 s; this request is served by the same instance that saved it.
  const b = (await call("/api/v1/branding")).json;
  assert.deepEqual([b.appName, b.footer], ["ZZ Brand Test", `© ${year} ZZ Co. ZZ legal line.`]);
  const dash = await admin.call("/dashboard");
  assert.match(dash.text, /<title>[^<]*ZZ Brand Test<\/title>/, "page titles");
  assert.ok(dash.text.includes("ZZ Brand Test") && dash.text.includes(`© ${year} ZZ Co. ZZ legal line.`), "sidebar name and footer");
  assert.ok(await db.activityLog.findFirst({ where: { action: "settings.branding" } }), "audited");
  assert.equal((await admin.call("/api/v1/branding", { method: "PATCH", body: { reset: true } })).status, 200);
  assert.equal((await call("/api/v1/branding")).json.appName, "Koda MarketingHub", "reset to defaults");
});

test("Logo: PNG/JPEG/WebP up to 2 MB, sniffed by content (SVG refused), public URL, back to default", async () => {
  assert.equal((await call("/api/v1/branding/logo", { form: file(png(), "logo.png", "image/png") })).status, 401);
  assert.equal((await priya.call("/api/v1/branding/logo", { form: file(png(), "logo.png", "image/png") })).status, 403);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await admin.call("/api/v1/branding/logo", { form: file(svg, "logo.png", "image/png") })).status, 400, "content is checked, not the name or type");
  assert.equal((await admin.call("/api/v1/branding/logo", { form: file(Buffer.alloc(2 * 1024 * 1024 + 10, 1), "big.png", "image/png") })).status, 400, "size limit");
  const up = await admin.call("/api/v1/branding/logo", { form: file(png(), "logo.png", "image/png") });
  assert.equal(up.status, 200, up.text);
  const b = (await call("/api/v1/branding")).json;
  assert.match(b.logoUrl, /^\/api\/v1\/branding\/logo\?v=\d+$/);
  const img = await call(b.logoUrl);
  assert.deepEqual([img.status, img.headers.get("content-type"), img.bytes.subarray(1, 4).toString()], [200, "image/png", "PNG"], "served publicly from storage");
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await admin.call("/api/v1/branding/logo", { method: "DELETE" })).status, 200);
  const back = await call("/api/v1/branding/logo");
  assert.equal(back.status, 307);
  assert.match(back.headers.get("location")!, /\/brand\/bright-koda-logo\.jpg$/);
});

test("Invitations: a branded \"You're invited\" email with a 72-hour set-password link; resend; managers only", async () => {
  await fetch(`${SEO}/__reset`);
  const email = `zz-invite-${Date.now()}@marketinghub.test`;
  const u = await admin.call("/api/v1/users", { body: { email, fullName: "ZZ Invitee", role: "MEMBER" } });
  assert.equal(u.status, 200, u.text);
  created.push(u.json.id);
  let mails = await get(`${SEO}/__mail`);
  const inv = mails.find((m: any) => m.to === email);
  assert.ok(inv, "invitation sent");
  assert.equal(inv.subject, "You're invited to Koda MarketingHub");
  assert.match(inv.html, /invited you to join <b>Koda MarketingHub<\/b>, the marketing workspace of Bright Koda/);
  assert.match(inv.html, /Accept invitation/);
  assert.match(inv.html, /\/reset-password\?token=[\w-]+&amp;invite=1/);
  assert.ok(inv.html.includes(`© ${year} Bright Koda. Bright Koda is a brand of Swing Capital LLC.`), "footer in every email");
  assert.ok(inv.html.includes("/brand/bright-koda-logo.jpg"), "logo in the email header");
  const tok = await db.verificationToken.findFirst({ where: { userId: u.json.id, type: "PASSWORD_RESET", usedAt: null } });
  const hours = (tok!.expiresAt.getTime() - Date.now()) / 3600e3;
  assert.ok(hours > 71 && hours <= 72, `valid 72 h (${hours.toFixed(1)})`);

  assert.equal((await leo.call(`/api/v1/users/${u.json.id}?action=resend-invite`, { body: {} })).status, 403);
  const again = await admin.call(`/api/v1/users/${u.json.id}?action=resend-invite`, { body: {} });
  assert.equal(again.status, 200, again.text);
  mails = await get(`${SEO}/__mail`);
  assert.equal(mails.filter((m: any) => m.to === email).length, 2);
  assert.equal(await db.verificationToken.count({ where: { userId: u.json.id, type: "PASSWORD_RESET", usedAt: null } }), 1, "the earlier link stops working");
  const leoId = (await db.user.findUnique({ where: { email: "leo@marketinghub.test" } }))!.id;
  assert.equal((await admin.call(`/api/v1/users/${leoId}?action=resend-invite`, { body: {} })).status, 400, "already signed in → use Forgot password");
  const page = await call("/reset-password?token=x&invite=1");
  assert.equal(page.status, 200);
});

test("Postmark: email through the Postmark API (token server-side), takes precedence over SMTP, errors reported", async () => {
  assert.equal((await admin.call("/api/v1/integrations", { body: { provider: "postmark", values: { serverToken: "wrong-token", from: "Koda MarketingHub <no-reply@zz.example>" } } })).status, 200);
  let pm = (await admin.call("/api/v1/integrations")).json.connections.find((c: any) => c.provider === "postmark");
  const bad = await admin.call(`/api/v1/integrations/${pm.id}?action=test`, { body: { to: "ops@zz.example" } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /valid Server token/);
  assert.equal((await db.integration.findUnique({ where: { id: pm.id } }))!.status, "ERROR");

  assert.equal((await admin.call("/api/v1/integrations", { body: { provider: "postmark", values: { serverToken: "mock-postmark", from: "Koda MarketingHub <no-reply@zz.example>", messageStream: "outbound" } } })).status, 200);
  pm = (await admin.call("/api/v1/integrations")).json.connections.find((c: any) => c.provider === "postmark");
  assert.ok(!JSON.stringify(pm).includes("mock-postmark"), "token never returned");
  const ok = await admin.call(`/api/v1/integrations/${pm.id}?action=test`, { body: { to: "ops@zz.example" } });
  assert.equal(ok.status, 200, ok.text);
  let sent = await get(`${SEO}/__postmark`);
  assert.deepEqual([sent.at(-1).to, sent.at(-1).from, sent.at(-1).stream, sent.at(-1).subject], ["ops@zz.example", "Koda MarketingHub <no-reply@zz.example>", "outbound", "Koda MarketingHub test email"]);
  assert.ok(sent.at(-1).html.includes("Bright Koda is a brand of Swing Capital LLC."));
  assert.equal((await db.integration.findUnique({ where: { id: pm.id } }))!.status, "CONNECTED");

  // App emails now go through Postmark (even with SMTP saved too).
  await admin.call("/api/v1/integrations", { body: { provider: "smtp", values: { service: "custom", host: "localhost", port: "2525", from: "x@zz.example" } } });
  const before = (await get(`${SEO}/__smtp`)).length;
  await fetch(`${BASE}/api/v1/auth/forgot-password`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ email: "priya.manager@marketinghub.test" }) });
  sent = await get(`${SEO}/__postmark`);
  assert.equal(sent.at(-1).subject, "Reset your Koda MarketingHub password");
  assert.equal((await get(`${SEO}/__smtp`)).length, before, "not via SMTP");
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "forgot:" } } });
  await db.integration.deleteMany({ where: { provider: { in: ["postmark", "smtp"] }, companyId: null } });
});

test("SMTP form offers the common mail services (Gmail, Microsoft 365, Zoho, Postmark, SES, SendGrid, Mailgun, Brevo, Mailjet)", async () => {
  const r = (await admin.call("/api/v1/integrations")).json;
  const smtp = r.providers.find((p: any) => p.key === "smtp");
  const service = smtp.fields.find((f: any) => f.key === "service");
  assert.deepEqual(service.options.map((o: any) => o.value), ["gmail", "microsoft365", "zoho", "postmark_smtp", "ses", "sendgrid", "mailgun", "brevo", "mailjet", "custom"]);
  assert.ok(r.providers.some((p: any) => p.key === "postmark" && p.fields.some((f: any) => f.key === "serverToken" && f.secret)), "Postmark API connection with a secret token field");
  assert.equal((await admin.call("/api/v1/integrations", { body: { provider: "smtp", values: { service: "gmail", host: "smtp.gmail.com", port: "587", user: "a@zz.example", pass: "app-password", from: "a@zz.example" } } })).status, 200);
  const saved = (await admin.call("/api/v1/integrations")).json.connections.find((c: any) => c.provider === "smtp");
  assert.ok(saved.credentials.some((c: any) => c.key === "service" && c.hint === "gmail"));
  assert.ok(!JSON.stringify(saved).includes("app-password"));
  await db.integration.deleteMany({ where: { provider: "smtp", companyId: null } });
});
