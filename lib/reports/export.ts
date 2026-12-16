import "server-only";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import PDFDocument from "pdfkit";
import type { ReportData, Table } from "./catalogue";
import { fmtChange, fmtValue } from "./format";
import { DEFAULT_BRANDING, footerLine, getBranding } from "@/lib/branding";

export type ExportFormat = "pdf" | "xlsx" | "csv";
type Rep = { title: string; data: unknown; aiSummary: string | null };
type Brand = { appName: string; footer: string };
const DEFAULT_BRAND: Brand = { appName: DEFAULT_BRANDING.appName, footer: footerLine(DEFAULT_BRANDING) };

const safeName = (s: string) => s.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").slice(0, 80);
export const exportFileName = (r: Rep, f: ExportFormat) => `${safeName(r.title)}.${f}`;
const csvSafe = (v: unknown) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v); // CSV/Excel formula injection

// ── Excel ──
export async function toXlsx(r: Rep, brand: Brand = DEFAULT_BRAND) {
  const d = r.data as ReportData;
  const wb = new ExcelJS.Workbook();
  wb.creator = brand.appName;
  const sum = wb.addWorksheet("Summary");
  sum.addRow([r.title]).font = { bold: true, size: 14 };
  sum.addRow([`${d.scope.label} · ${d.period.label} (${d.period.start} – ${d.period.end}) · compared with ${d.period.prevStart} – ${d.period.prevEnd}`]);
  sum.addRow([`Generated ${d.generatedAt.slice(0, 16).replace("T", " ")} UTC`]);
  if (r.aiSummary) {
    sum.addRow([]);
    sum.addRow(["Executive summary (AI-drafted, approved by a manager)"]).font = { bold: true };
    r.aiSummary.split(/\r?\n/).forEach((l) => sum.addRow([csvSafe(l)]));
  }
  sum.addRow([]);
  sum.addRow(["Section", "Metric", "Value", "Previous period", "Change", "Source"]).font = { bold: true };
  for (const s of d.sections) {
    if (!s.available || !s.kpis.length) sum.addRow([s.title, s.empty ?? "No data", "", "", "", s.source]);
    for (const k of s.kpis) sum.addRow([s.title, k.label, k.value ?? "", k.prev ?? "", fmtChange(k) ?? "", s.source]);
  }
  sum.columns.forEach((c, i) => (c.width = i === 0 ? 34 : i === 1 ? 38 : 18));
  const used = new Set(["Summary"]);
  for (const s of d.sections) {
    for (const t of s.tables) {
      if (!t.rows.length) continue;
      let name = `${s.title}`.replace(/[\\/?*[\]:]/g, " ").slice(0, 24);
      for (let i = 2; used.has(name); i++) name = `${name.slice(0, 21)} ${i}`;
      used.add(name);
      const ws = wb.addWorksheet(name);
      ws.addRow([t.title]).font = { bold: true };
      ws.addRow(t.columns.map((c) => c.label)).font = { bold: true };
      t.rows.forEach((row) => ws.addRow(t.columns.map((c) => csvSafe(row[c.key] ?? ""))));
      if (t.note) ws.addRow([t.note]);
      if (t.total && t.total > t.rows.length) ws.addRow([`Showing ${t.rows.length} of ${t.total}`]);
      ws.columns.forEach((c) => (c.width = 20));
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ── CSV: KPIs first, then each table as its own block ──
export function toCsv(r: Rep) {
  const d = r.data as ReportData;
  const blocks: string[] = [];
  blocks.push(Papa.unparse({ fields: ["Section", "Metric", "Value", "Previous period", "Change", "Unit", "Currency", "Source", "Period"], data: d.sections.flatMap((s) => s.kpis.map((k) => [csvSafe(s.title), csvSafe(k.label), k.value ?? "", k.prev ?? "", fmtChange(k) ?? "", k.unit ?? "int", k.currency ?? "", csvSafe(s.source), `${d.period.start}..${d.period.end}`])) }));
  for (const s of d.sections) for (const t of s.tables) if (t.rows.length) blocks.push(`${Papa.unparse([[csvSafe(`${s.title} — ${t.title}`)]])}\r\n${Papa.unparse({ fields: t.columns.map((c) => c.label), data: t.rows.map((row) => t.columns.map((c) => csvSafe(row[c.key] ?? ""))) })}`);
  return "﻿" + blocks.join("\r\n\r\n");
}

// ── PDF (pdfkit, built-in fonts → WinAnsi characters only) ──
const WINANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const pdfText = (s: unknown) =>
  String(s ?? "")
    .replace(/→/g, "->")
    .replace(/≈/g, "~")
    .replace(/★/g, "*")
    .replace(/−/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, (c) => (WINANSI_EXTRA.includes(c) ? c : "?"));

export function toPdf(r: Rep, brand: Brand = DEFAULT_BRAND): Promise<Buffer> {
  const d = r.data as ReportData;
  const doc = new PDFDocument({ size: "A4", margin: 40, info: { Title: pdfText(r.title), Author: pdfText(brand.appName) } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const W = doc.page.width - 80;
  const ensure = (h: number) => {
    if (doc.y + h > doc.page.height - 50) doc.addPage();
  };
  const accent = "#4f46e5";

  doc.fillColor(accent).fontSize(9).text(pdfText(`${brand.appName.toUpperCase()} REPORT`));
  doc.moveDown(0.3).fillColor("#0f172a").font("Helvetica-Bold").fontSize(17).text(pdfText(r.title), { width: W });
  doc.moveDown(0.3).font("Helvetica").fontSize(9).fillColor("#475569").text(pdfText(`${d.scope.label} · ${d.period.label}: ${d.period.start} to ${d.period.end} · compared with ${d.period.prevStart} to ${d.period.prevEnd} · generated ${d.generatedAt.slice(0, 16).replace("T", " ")} UTC`), { width: W });
  doc.moveDown(0.8);

  if (r.aiSummary) {
    doc.font("Helvetica-Bold").fontSize(11).fillColor("#0f172a").text("Executive summary");
    doc.font("Helvetica").fontSize(8).fillColor("#64748b").text("AI-drafted from the numbers below and approved by a manager.");
    doc.moveDown(0.3).fontSize(9.5).fillColor("#1e293b").text(pdfText(r.aiSummary), { width: W, lineGap: 1.5 });
    doc.moveDown(0.8);
  }

  for (const s of d.sections) {
    ensure(80);
    doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).strokeColor("#e2e8f0").stroke();
    doc.moveDown(0.5).font("Helvetica-Bold").fontSize(12.5).fillColor("#0f172a").text(pdfText(s.title));
    doc.font("Helvetica").fontSize(7.5).fillColor("#64748b").text(pdfText(`Source: ${s.source}`));
    doc.moveDown(0.4);
    if (!s.available || (!s.kpis.length && !s.tables.some((t) => t.rows.length))) {
      doc.fontSize(9).fillColor("#64748b").text(pdfText(s.empty ?? "No data for this period."));
      doc.moveDown(0.8);
      continue;
    }
    // KPI table
    if (s.kpis.length) {
      const cols = [W * 0.46, W * 0.18, W * 0.18, W * 0.18];
      const head = ["Metric", "This period", "Previous", "Change"];
      ensure(16 * (s.kpis.length + 1));
      let y = doc.y;
      doc.font("Helvetica-Bold").fontSize(8).fillColor("#475569");
      head.forEach((h, i) => doc.text(h, 40 + cols.slice(0, i).reduce((a, b) => a + b, 0), y, { width: cols[i] - 4, align: i ? "right" : "left" }));
      y += 13;
      doc.font("Helvetica").fontSize(8.5);
      for (const k of s.kpis) {
        ensure(14);
        if (doc.y > y) y = doc.y;
        const ch = fmtChange(k);
        const good = k.value != null && k.prev != null && k.value !== k.prev ? (k.value > k.prev) !== !!k.invert : null;
        const cells = [pdfText(k.label + (k.note ? ` (${k.note})` : "")), pdfText(fmtValue(k.value, k.unit, k.currency)), pdfText(fmtValue(k.prev ?? null, k.unit, k.currency)), pdfText(ch ?? "—")];
        cells.forEach((c, i) => doc.fillColor(i === 3 && good != null ? (good ? "#047857" : "#be123c") : "#1e293b").text(c, 40 + cols.slice(0, i).reduce((a, b) => a + b, 0), y, { width: cols[i] - 4, align: i ? "right" : "left", lineBreak: i === 0 }));
        y = Math.max(doc.y, y + 12);
        doc.y = y;
      }
      doc.x = 40;
      doc.moveDown(0.6);
    }
    // First chart as simple bars
    const ch = s.charts.find((c) => c.points.length > 1 && c.points.some((p) => Number(p[c.keys[0].key] ?? 0) !== 0));
    if (ch) {
      const key = ch.keys[0].key;
      const vals = ch.points.map((p) => Number(p[key] ?? 0));
      const max = Math.max(...vals, 1);
      const h = 70;
      ensure(h + 30);
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#334155").text(pdfText(`${ch.title} — ${ch.keys[0].label}`), 40, doc.y);
      const top = doc.y + 4;
      const bw = Math.max(2, Math.min(28, W / vals.length - 2));
      vals.forEach((v, i) => {
        const bh = (v / max) * h;
        doc.rect(40 + i * (bw + 2), top + h - bh, bw, bh).fill(accent);
      });
      doc.fillColor("#64748b").font("Helvetica").fontSize(6.5).text(pdfText(String(ch.points[0].x)), 40, top + h + 3).text(pdfText(String(ch.points[ch.points.length - 1].x)), 40, top + h + 3, { width: W, align: "right" });
      doc.text(`max ${fmtValue(max)}`, 40, top - 2, { width: W, align: "right" });
      doc.x = 40;
      doc.y = top + h + 14;
    }
    for (const t of s.tables) if (t.rows.length) pdfTable(doc, t, W, ensure);
    for (const note of s.notes) doc.font("Helvetica-Oblique").fontSize(7.5).fillColor("#64748b").text(pdfText(note), 40, doc.y, { width: W });
    doc.moveDown(0.8);
  }
  doc.font("Helvetica").fontSize(7).fillColor("#94a3b8").text(pdfText(`Numbers come from connected APIs or manual entries as labelled; nothing is estimated by ${brand.appName}. Third-party traffic figures are provider estimates. ${brand.footer}`), 40, doc.y, { width: W });
  doc.end();
  return done;
}

function pdfTable(doc: PDFKit.PDFDocument, t: Table, W: number, ensure: (h: number) => void) {
  const cols = t.columns.slice(0, 7);
  const cw = W / cols.length;
  ensure(40);
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#334155").text(pdfText(t.title), 40, doc.y);
  let y = doc.y + 2;
  doc.fontSize(7).fillColor("#64748b");
  cols.forEach((c, i) => doc.text(pdfText(c.label), 40 + i * cw, y, { width: cw - 4, lineBreak: false, ellipsis: true }));
  y += 10;
  doc.font("Helvetica").fontSize(7.5).fillColor("#1e293b");
  for (const row of t.rows.slice(0, 25)) {
    if (y + 11 > doc.page.height - 50) {
      doc.addPage();
      y = doc.y;
    }
    cols.forEach((c, i) => doc.text(pdfText(fmtValue(row[c.key] as number | string | null, c.unit)), 40 + i * cw, y, { width: cw - 4, lineBreak: false, ellipsis: true }));
    y += 11;
  }
  doc.x = 40;
  doc.y = y + 2;
  const more = (t.total ?? t.rows.length) - Math.min(25, t.rows.length);
  if (more > 0) doc.fontSize(7).fillColor("#64748b").text(`+ ${more} more rows in the Excel / CSV export`, 40, doc.y);
  if (t.note) doc.fontSize(7).fillColor("#64748b").text(pdfText(t.note), 40, doc.y, { width: W });
  doc.moveDown(0.6);
}

export async function renderExport(r: Rep, f: ExportFormat): Promise<{ body: Buffer | string; type: string; name: string }> {
  const b = await getBranding();
  const brand: Brand = { appName: b.appName, footer: footerLine(b) };
  if (f === "xlsx") return { body: await toXlsx(r, brand), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name: exportFileName(r, f) };
  if (f === "csv") return { body: toCsv(r), type: "text/csv; charset=utf-8", name: exportFileName(r, f) };
  return { body: await toPdf(r, brand), type: "application/pdf", name: exportFileName(r, f) };
}
