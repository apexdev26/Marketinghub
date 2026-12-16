import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { db } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { footerLine, getBranding, logoUrl } from "@/lib/branding";
import { fetchWithRetry, ProviderError } from "@/lib/integrations/http";

export type MailAttachment = { filename: string; content: Buffer | string; contentType: string };
type SmtpConfig = { host: string; port: number; user?: string; pass?: string; from?: string; source: "settings" | "env" };
type PostmarkConfig = { token: string; from: string; stream: string };

/**
 * How email is sent, in this order:
 *   1. Postmark Email API (Settings → Integrations → Postmark, or POSTMARK_SERVER_TOKEN + POSTMARK_FROM)
 *   2. SMTP saved in Settings → Integrations → Email (SMTP) — any provider (Gmail, Microsoft 365, SES, SendGrid…)
 *   3. SMTP_* environment variables
 *   4. Development: printed to the server console (or captured by the test mock).
 * Cached briefly so a burst of emails doesn't re-read and decrypt the credentials for each one.
 */
let cached: { at: number; smtp: SmtpConfig | null; postmark: PostmarkConfig | null } | null = null;
async function creds(provider: string) {
  const i = await db.integration.findFirst({ where: { provider, companyId: null }, include: { credentials: true } });
  return i ? Object.fromEntries(i.credentials.map((x) => [x.key, decrypt(x.encrypted)])) : ({} as Record<string, string>);
}
async function config(fresh = false) {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached;
  const [s, p] = await Promise.all([creds("smtp"), creds("postmark")]);
  let smtp: SmtpConfig | null = null;
  if (s.host) smtp = { host: s.host, port: Number(s.port) || 587, user: s.user || undefined, pass: s.pass || undefined, from: s.from || undefined, source: "settings" };
  else if (process.env.SMTP_HOST) smtp = { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), user: process.env.SMTP_USER || undefined, pass: process.env.SMTP_PASS || undefined, from: process.env.SMTP_FROM, source: "env" };
  let postmark: PostmarkConfig | null = null;
  if (p.serverToken && p.from) postmark = { token: p.serverToken, from: p.from, stream: p.messageStream || "outbound" };
  else if (process.env.POSTMARK_SERVER_TOKEN && process.env.POSTMARK_FROM) postmark = { token: process.env.POSTMARK_SERVER_TOKEN, from: process.env.POSTMARK_FROM, stream: process.env.POSTMARK_MESSAGE_STREAM || "outbound" };
  cached = { at: Date.now(), smtp, postmark };
  return cached;
}
export async function smtpConfig(fresh = false) {
  return (await config(fresh)).smtp;
}
export const forgetSmtpConfig = () => {
  cached = null;
  transporters.clear();
};

const transporters = new Map<string, Transporter>();
function transport(cfg: SmtpConfig) {
  const key = JSON.stringify([cfg.host, cfg.port, cfg.user, cfg.pass]);
  let t = transporters.get(key);
  if (!t) {
    t = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.port === 465, auth: cfg.user ? { user: cfg.user, pass: cfg.pass ?? "" } : undefined, connectionTimeout: 20_000, greetingTimeout: 20_000 });
    transporters.clear(); // settings changed — drop old connections
    transporters.set(key, t);
  }
  return t;
}

// TESTING ONLY: POSTMARK_API_BASE_OVERRIDE routes Postmark calls to the mock (scripts/mock-seo.mjs). Never set in production.
const POSTMARK = () => (process.env.POSTMARK_API_BASE_OVERRIDE ?? "https://api.postmarkapp.com").replace(/\/$/, "");
async function sendPostmark(cfg: PostmarkConfig, to: string, subject: string, html: string, attachments: MailAttachment[]) {
  const res = await fetchWithRetry("Postmark", `${POSTMARK()}/email`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": cfg.token },
    body: JSON.stringify({
      From: cfg.from,
      To: to,
      Subject: subject,
      HtmlBody: html,
      MessageStream: cfg.stream,
      Attachments: attachments.map((a) => ({ Name: a.filename, Content: (typeof a.content === "string" ? Buffer.from(a.content) : a.content).toString("base64"), ContentType: a.contentType })),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { ErrorCode?: number; Message?: string; MessageID?: string };
  const ok = res.ok && (json.ErrorCode ?? 0) === 0;
  await db.integration.updateMany({ where: { provider: "postmark", companyId: null }, data: ok ? { status: "CONNECTED", lastError: null, lastSyncedAt: new Date() } : { status: "ERROR", lastError: `Postmark: ${json.Message ?? `HTTP ${res.status}`}`.slice(0, 500) } });
  if (!ok) throw new ProviderError("Postmark", res.status, `Postmark: ${json.Message ?? `HTTP ${res.status}`}${json.ErrorCode ? ` (code ${json.ErrorCode})` : ""}`);
  return { messageId: json.MessageID };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Every email gets the same frame: logo + product name on top, the footer line (© … company) at the bottom. */
async function frame(inner: string) {
  const b = await getBranding();
  const logo = logoUrl(b);
  const logoAbs = logo.startsWith("http") ? logo : appUrl(logo);
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b;max-width:640px;margin:0 auto">
<table role="presentation" style="border-collapse:collapse;margin:0 0 16px"><tr><td style="padding:0 10px 0 0"><img src="${esc(logoAbs)}" alt="" width="36" height="36" style="border-radius:8px;display:block"></td><td style="font-weight:600;font-size:16px;color:#0f172a">${esc(b.appName)}</td></tr></table>
${inner}
<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px">
<p style="font-size:11px;color:#94a3b8;margin:0">${esc(footerLine(b))}</p></div>`;
}

export async function sendMail(to: string, subject: string, html: string, attachments: MailAttachment[] = [], opts: { via?: "postmark" | "smtp" } = {}) {
  const cfg = await config();
  const body = await frame(html);
  const postmark = opts.via === "smtp" ? null : cfg.postmark;
  if (postmark) return sendPostmark(postmark, to, subject, body, attachments);
  if (opts.via === "postmark") throw new Error("Postmark isn't configured");
  const smtp = cfg.smtp;
  if (!smtp) {
    // TEST-ONLY: the mock instance captures emails so tests can check them. Only a localhost URL is honoured.
    const capture = process.env.MAIL_CAPTURE_URL;
    if (capture && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(capture)) {
      const files = attachments.map((a) => { const b = typeof a.content === "string" ? Buffer.from(a.content) : a.content; return { filename: a.filename, contentType: a.contentType, size: b.byteLength, head: b.subarray(0, 8).toString("latin1") }; });
      await fetch(capture, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to, subject, html: body, attachments: files }) });
      return { captured: true };
    }
    console.log(`\n[mail:dev] To: ${to}\nSubject: ${subject}\n${body.replace(/<[^>]+>/g, " ")}${attachments.length ? `\nAttachments: ${attachments.map((a) => `${a.filename} (${typeof a.content === "string" ? a.content.length : a.content.byteLength} bytes)`).join(", ")}` : ""}\n`);
    return { dev: true };
  }
  const fromName = (await getBranding()).appName;
  return transport(smtp).sendMail({ from: smtp.from ?? (smtp.user ? `"${fromName.replace(/"/g, "")}" <${smtp.user}>` : undefined), to, subject, html: body, attachments });
}

export const appUrl = (path: string) => `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}${path}`;
