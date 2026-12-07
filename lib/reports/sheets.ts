import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertManages, getScope } from "@/lib/auth/scope";
import { badRequest, forbidden } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { googleFetch } from "@/lib/google/oauth";
import { G, GOOGLE_PRODUCTS } from "@/lib/google/endpoints";
import type { ReportData } from "./catalogue";
import { fmtChange } from "./format";
import { getReport } from "./generate";

type Cell = string | number;
type Sheet = { title: string; rows: Cell[][] };

/** The report as sheets: a summary (KPIs vs previous period, approved AI summary) and one sheet per table. */
export function reportSheets(r: { title: string; data: unknown; aiSummary: string | null }): Sheet[] {
  const d = r.data as ReportData;
  const summary: Cell[][] = [
    [r.title],
    [`${d.scope.label} · ${d.period.label} (${d.period.start} – ${d.period.end}) · compared with ${d.period.prevStart} – ${d.period.prevEnd}`],
    [`Generated ${d.generatedAt.slice(0, 16).replace("T", " ")} UTC`],
  ];
  if (r.aiSummary) summary.push([], ["Executive summary (AI-drafted, approved by a manager)"], ...r.aiSummary.split(/\r?\n/).map((l) => [l]));
  summary.push([], ["Section", "Metric", "Value", "Previous period", "Change", "Source"]);
  for (const s of d.sections) {
    if (!s.available || !s.kpis.length) summary.push([s.title, s.empty ?? "No data", "", "", "", s.source]);
    for (const k of s.kpis) summary.push([s.title, k.label, k.value ?? "", k.prev ?? "", fmtChange(k) ?? "", s.source]);
  }
  const sheets: Sheet[] = [{ title: "Summary", rows: summary }];
  const used = new Set(["Summary"]);
  for (const s of d.sections) {
    for (const t of s.tables) {
      if (!t.rows.length) continue;
      let name = s.title.replace(/[\\/?*[\]:']/g, " ").slice(0, 90);
      for (let i = 2; used.has(name); i++) name = `${name.slice(0, 86)} ${i}`;
      used.add(name);
      const rows: Cell[][] = [[t.title], t.columns.map((c) => c.label), ...t.rows.map((row) => t.columns.map((c) => (row[c.key] ?? "") as Cell))];
      if (t.note) rows.push([t.note]);
      if (t.total && t.total > t.rows.length) rows.push([`Showing ${t.rows.length} of ${t.total}`]);
      sheets.push({ title: name, rows });
    }
  }
  return sheets.slice(0, 100);
}

/** The company's Google connection with the Sheets permission, or null. */
export async function sheetsConnection(companyId: string) {
  return db.integration.findFirst({ where: { provider: GOOGLE_PRODUCTS.sheets.provider, companyId, status: "CONNECTED" }, select: { id: true, externalAccount: true } });
}

/**
 * Create a Google Sheet with the report in the Google account connected for the report's company (Sheets permission:
 * drive.file — the app can only see files it created). Values are written RAW, so nothing is interpreted as a formula.
 */
export async function exportReportToSheets(user: SessionUser, reportId: string) {
  const r = await getReport(user, reportId);
  if (!r.companyId) throw badRequest("Google Sheets export works for single-company reports — download Excel for this one");
  const scope = await getScope(user);
  if (scope.role === "MEMBER") throw forbidden("Exports to the client's Google account are done by managers");
  assertManages(scope, r.companyId);
  const conn = await sheetsConnection(r.companyId);
  if (!conn) throw badRequest("Connect Google Sheets for this company first (Settings → Integrations → Google, tick “Google Sheets”)");
  const sheets = reportSheets(r);
  const created = await googleFetch<{ spreadsheetId: string; spreadsheetUrl: string }>(conn.id, `${G.sheets}/spreadsheets`, {
    body: { properties: { title: r.title.slice(0, 200) }, sheets: sheets.map((s, i) => ({ properties: { sheetId: i, title: s.title, gridProperties: { rowCount: Math.max(s.rows.length + 5, 50), columnCount: Math.max(...s.rows.map((x) => x.length), 6) } } })) },
  });
  await googleFetch(conn.id, `${G.sheets}/spreadsheets/${encodeURIComponent(created.spreadsheetId)}/values:batchUpdate`, {
    body: { valueInputOption: "RAW", data: sheets.map((s) => ({ range: `'${s.title}'!A1`, majorDimension: "ROWS", values: s.rows.map((row) => row.map((v) => (typeof v === "number" ? v : String(v)))) })) },
  });
  await audit({ userId: user.id, action: "report.sheets_export", entityType: "Report", entityId: r.id, companyId: r.companyId, summary: `Exported "${r.title.slice(0, 80)}" to Google Sheets (${conn.externalAccount ?? "connected account"})` });
  return { url: created.spreadsheetUrl, spreadsheetId: created.spreadsheetId };
}
