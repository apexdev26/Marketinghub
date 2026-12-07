import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { db } from "@/lib/db";
import { decrypt } from "@/lib/crypto";

export type MailAttachment = { filename: string; content: Buffer | string; contentType: string };
type SmtpConfig = { host: string; port: number; user?: string; pass?: string; from?: string; source: "settings" | "env" };

/**
 * SMTP settings: Settings → Integrations → Email (SMTP) when saved there, otherwise the SMTP_* environment variables.
 * Cached briefly so a burst of emails doesn't re-read and decrypt the credentials for each one.
 */
let cached: { at: number; cfg: SmtpConfig | null } | null = null;
export async function smtpConfig(fresh = false): Promise<SmtpConfig | null> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.cfg;
  let cfg: SmtpConfig | null = null;
  const i = await db.integration.findFirst({ where: { provider: "smtp", companyId: null }, include: { credentials: true } });
  const c = i ? Object.fromEntries(i.credentials.map((x) => [x.key, decrypt(x.encrypted)])) : {};
  if (c.host) cfg = { host: c.host, port: Number(c.port) || 587, user: c.user || undefined, pass: c.pass || undefined, from: c.from || undefined, source: "settings" };
  else if (process.env.SMTP_HOST) cfg = { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), user: process.env.SMTP_USER || undefined, pass: process.env.SMTP_PASS || undefined, from: process.env.SMTP_FROM, source: "env" };
  cached = { at: Date.now(), cfg };
  return cfg;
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

export async function sendMail(to: string, subject: string, html: string, attachments: MailAttachment[] = []) {
  const cfg = await smtpConfig();
  if (!cfg) {
    // TEST-ONLY: the mock instance captures emails so tests can check them. Only a localhost URL is honoured.
    const capture = process.env.MAIL_CAPTURE_URL;
    if (capture && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(capture)) {
      const files = attachments.map((a) => { const b = typeof a.content === "string" ? Buffer.from(a.content) : a.content; return { filename: a.filename, contentType: a.contentType, size: b.byteLength, head: b.subarray(0, 8).toString("latin1") }; });
      await fetch(capture, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to, subject, html, attachments: files }) });
      return { captured: true };
    }
    console.log(`\n[mail:dev] To: ${to}\nSubject: ${subject}\n${html.replace(/<[^>]+>/g, " ")}${attachments.length ? `\nAttachments: ${attachments.map((a) => `${a.filename} (${typeof a.content === "string" ? a.content.length : a.content.byteLength} bytes)`).join(", ")}` : ""}\n`);
    return { dev: true };
  }
  return transport(cfg).sendMail({ from: cfg.from ?? cfg.user, to, subject, html, attachments });
}

export const appUrl = (path: string) => `${process.env.APP_URL ?? "http://localhost:3000"}${path}`;
