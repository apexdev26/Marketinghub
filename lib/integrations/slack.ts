// Slack alerts through an incoming webhook (https://api.slack.com/messaging/webhooks). Global: one channel for the
// agency. No "server-only" so the job runner can use it.
import type { NotificationType } from "@prisma/client";
import { db } from "../db";
import { decrypt } from "../crypto";
import { fetchWithRetry, ProviderError } from "./http";
import { getBranding } from "../branding";

/** Alert types forwarded to Slack (task-level notifications stay in the app). */
export const SLACK_TYPES: NotificationType[] = ["REVIEW_NEGATIVE", "BACKLINK_LOST", "WEBSITE_ERROR", "RANKING_CHANGE", "CAMPAIGN_ALERT", "COMPETITOR_ALERT", "AEO_CHANGE", "POST_FAILED", "REPORT_READY"];
const EMOJI: Partial<Record<NotificationType, string>> = { REVIEW_NEGATIVE: ":warning:", BACKLINK_LOST: ":link:", WEBSITE_ERROR: ":rotating_light:", RANKING_CHANGE: ":chart_with_upwards_trend:", CAMPAIGN_ALERT: ":moneybag:", COMPETITOR_ALERT: ":eyes:", AEO_CHANGE: ":robot_face:", POST_FAILED: ":x:", REPORT_READY: ":bar_chart:" };

const HOOK = /^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[A-Za-z0-9/_-]+$/;
/** Only real Slack webhook URLs are accepted (the URL is user-entered — never let it point anywhere else). */
export const isSlackWebhook = (u: string) => HOOK.test(u.trim());

/** Webhook URL from Settings → Integrations, else SLACK_WEBHOOK_URL. */
export async function slackWebhook() {
  const i = await db.integration.findFirst({ where: { provider: "slack", companyId: null }, include: { credentials: true } });
  const fromSettings = i?.credentials.find((c) => c.key === "webhookUrl");
  const url = fromSettings ? decrypt(fromSettings.encrypted) : process.env.SLACK_WEBHOOK_URL;
  return url && isSlackWebhook(url) ? url : null;
}

// TESTING ONLY: SLACK_API_BASE_OVERRIDE sends webhook posts to a mock (scripts/mock-seo.mjs). Never set in production.
const target = (url: string) => (process.env.SLACK_API_BASE_OVERRIDE ? url.replace("https://hooks.slack.com", process.env.SLACK_API_BASE_OVERRIDE.replace(/\/$/, "")) : url);
/** Slack's mrkdwn needs &, < and > escaped (they delimit links and mentions). */
export const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function postToSlack(url: string, text: string) {
  const res = await fetchWithRetry("Slack", target(url), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, unfurl_links: false }) }, { retries: 2, timeoutMs: 15_000 });
  const body = await res.text().catch(() => "");
  const ok = res.ok && body.trim() === "ok";
  await db.integration.updateMany({ where: { provider: "slack", companyId: null }, data: ok ? { status: "CONNECTED", lastError: null, lastSyncedAt: new Date() } : { status: "ERROR", lastError: `Slack: ${body.slice(0, 200) || `HTTP ${res.status}`}` } });
  if (!ok) throw new ProviderError("Slack", res.status, `Slack: ${body.slice(0, 200) || `HTTP ${res.status}`}`);
}

const appUrl = (path: string) => `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}${path}`;

/**
 * Job: forward new alert notifications (last 24 h) to Slack, one message per alert — the same alert sent to several
 * people in the app is posted once. At most 20 messages per run (Slack allows about one per second per webhook).
 */
export async function slackAlertsJob(now = new Date()) {
  const url = await slackWebhook();
  if (!url) return { skipped: "Slack not configured" };
  const { appName } = await getBranding();
  const rows = await db.notification.findMany({ where: { slackSentAt: null, type: { in: SLACK_TYPES }, createdAt: { gte: new Date(now.getTime() - 864e5) } }, orderBy: { createdAt: "asc" }, take: 1000, select: { id: true, type: true, title: true, body: true, link: true, companyId: true, company: { select: { name: true } } } });
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = [r.type, r.title, r.link, r.companyId].join("|");
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  let sent = 0;
  for (const g of [...groups.values()].slice(0, 20)) {
    const n = g[0];
    const text = [
      `${EMOJI[n.type] ?? ":bell:"} *${slackEscape(n.title)}*${n.company ? ` — ${slackEscape(n.company.name)}` : ""}`,
      n.body ? slackEscape(n.body.slice(0, 500)) : null,
      n.link ? `<${appUrl(n.link)}|Open in ${slackEscape(appName)}>` : null,
    ].filter(Boolean).join("\n");
    await postToSlack(url, text);
    await db.notification.updateMany({ where: { id: { in: g.map((x) => x.id) } }, data: { slackSentAt: now } });
    sent++;
  }
  return { sent, pending: Math.max(0, groups.size - sent) };
}
