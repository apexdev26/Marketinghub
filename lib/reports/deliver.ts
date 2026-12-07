import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertManages, getScope } from "@/lib/auth/scope";
import { badRequest, forbidden } from "@/lib/errors";
import { appUrl, sendMail } from "@/lib/mail";
import { audit } from "@/lib/services/audit";
import { notify } from "@/lib/services/notifications";
import { reviewersFor } from "@/lib/ai/assistant";
import type { ReportData } from "./catalogue";
import { renderExport, type ExportFormat } from "./export";
import { fmtChange, fmtValue } from "./format";
import { getReport } from "./generate";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
export const FORMATS: ExportFormat[] = ["pdf", "xlsx", "csv"];

export function cleanRecipients(list: string[]) {
  const out = [...new Set(list.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const bad = out.filter((e) => !EMAIL.test(e));
  if (bad.length) throw badRequest(`Invalid email address: ${bad[0]}`);
  if (!out.length) throw badRequest("Add at least one recipient");
  if (out.length > 25) throw badRequest("At most 25 recipients");
  return out;
}
export const cleanFormats = (f: string[]) => {
  const out = [...new Set(f.map((x) => x.toLowerCase()))].filter((x): x is ExportFormat => (FORMATS as string[]).includes(x));
  return out.length ? out : (["pdf"] as ExportFormat[]);
};

function emailHtml(r: { id: string; title: string; aiSummary: string | null; data: unknown }) {
  const d = r.data as ReportData;
  const kpis = d.sections
    .filter((s) => s.available && s.kpis.length)
    .map((s) => `<tr><td colspan="3" style="padding:10px 0 4px;font-weight:600;color:#0f172a">${esc(s.title)}</td></tr>${s.kpis.slice(0, 3).map((k) => `<tr><td style="padding:2px 12px 2px 0;color:#334155">${esc(k.label)}</td><td style="padding:2px 12px;text-align:right">${esc(fmtValue(k.value, k.unit, k.currency))}</td><td style="padding:2px 0;color:#64748b;text-align:right">${esc(fmtChange(k) ?? "")}</td></tr>`).join("")}`)
    .join("");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b;max-width:640px">
<p style="color:#4f46e5;font-size:12px;letter-spacing:.05em">MARKETINGHUB REPORT</p>
<h2 style="margin:4px 0">${esc(r.title)}</h2>
<p style="color:#64748b">${esc(d.period.start)} – ${esc(d.period.end)} · compared with ${esc(d.period.prevStart)} – ${esc(d.period.prevEnd)}</p>
${r.aiSummary ? `<h3 style="margin-top:20px">Executive summary</h3><p style="white-space:pre-line">${esc(r.aiSummary)}</p><p style="font-size:11px;color:#94a3b8">AI-drafted from the report's numbers and approved by a manager.</p>` : ""}
<h3 style="margin-top:20px">Highlights</h3><table style="border-collapse:collapse;font-size:13px">${kpis || "<tr><td>No data for this period.</td></tr>"}</table>
<p style="margin-top:20px">The full report is attached${appUrl ? ` and available in MarketingHub: <a href="${esc(appUrl(`/reports/${r.id}`))}">open the report</a>` : ""}.</p>
<p style="font-size:11px;color:#94a3b8">Numbers come from connected APIs or manual entries as labelled in the report.</p></div>`;
}

/** Email the report (each recipient separately, with the chosen attachments). */
export async function deliverReport(reportId: string) {
  const r = await db.report.findUniqueOrThrow({ where: { id: reportId } });
  if (!r.recipients.length) throw badRequest("No recipients");
  const sent: string[] = [];
  try {
    const files = await Promise.all(cleanFormats(r.formats).map((f) => renderExport(r, f)));
    for (const to of r.recipients) {
      await sendMail(to, r.title.slice(0, 180), emailHtml(r), files.map((f) => ({ filename: f.name, content: f.body, contentType: f.type })));
      sent.push(to);
    }
    await db.report.update({ where: { id: r.id }, data: { delivery: "SENT", sentAt: new Date(), deliveryError: null } });
    await audit({ userId: r.createdById, action: "report.sent", entityType: "Report", entityId: r.id, companyId: r.companyId, summary: `Emailed "${r.title.slice(0, 80)}" to ${r.recipients.length} recipient(s) (${cleanFormats(r.formats).join(", ")})` });
    return { sent: r.recipients.length };
  } catch (e) {
    // Keep only the recipients who didn't get it, so sending again doesn't email anyone twice.
    const rest = r.recipients.filter((x) => !sent.includes(x));
    const msg = `${(e as Error).message.slice(0, 400)}${sent.length ? ` — already sent to ${sent.join(", ")}; sending again goes only to the others` : ""}`;
    await db.report.update({ where: { id: r.id }, data: { delivery: "FAILED", deliveryError: msg, ...(sent.length ? { recipients: rest } : {}) } });
    await notify([r.createdById], { type: "REPORT_READY", title: `Report email failed: ${r.title.slice(0, 120)}`, body: msg.slice(0, 200), link: `/reports/${r.id}`, companyId: r.companyId ?? undefined }).catch(() => {});
    throw e;
  }
}

/**
 * Send a report now (managers). With an AI summary drafted but not yet approved, `waitForSummary` holds the email
 * until a manager approves the summary; otherwise the report goes without it.
 */
export async function sendReport(user: SessionUser, id: string, input: { recipients: string[]; formats: string[]; waitForSummary?: boolean }) {
  const r = await getReport(user, id);
  const scope = await getScope(user);
  if (r.companyId) assertManages(scope, r.companyId);
  else if (scope.role === "MEMBER") throw forbidden();
  const recipients = cleanRecipients(input.recipients);
  const formats = cleanFormats(input.formats);
  const pendingSummary = !!r.aiSummaryId && !r.aiSummary;
  await db.report.update({ where: { id }, data: { recipients, formats, delivery: input.waitForSummary && pendingSummary ? "AWAITING_APPROVAL" : r.delivery } });
  if (input.waitForSummary && pendingSummary) {
    const g = await db.aiGeneration.findUnique({ where: { id: r.aiSummaryId! } });
    if (g?.status === "DRAFT") {
      await db.aiGeneration.update({ where: { id: g.id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date() } });
      await notify(await reviewersFor(g.companyId), { type: "AI_SUBMITTED", title: `Report summary waiting for approval: ${r.title.slice(0, 80)}`, link: `/ai/${g.id}`, companyId: g.companyId ?? undefined }, user.id);
    }
    await audit({ userId: user.id, action: "report.send_queued", entityType: "Report", entityId: id, companyId: r.companyId, summary: `Queued "${r.title.slice(0, 80)}" for ${recipients.length} recipient(s) — waiting for the AI summary's approval` });
    return { queued: true };
  }
  return deliverReport(id);
}
