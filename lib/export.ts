import "server-only";
import Papa from "papaparse";
import ExcelJS from "exceljs";

export type Column<T> = { header: string; value: (row: T) => string | number | null | undefined | Date };

export async function exportRows<T>(rows: T[], columns: Column<T>[], format: "csv" | "xlsx", filename: string) {
  const data = rows.map((r) =>
    columns.map((c) => {
      const v = c.value(r);
      return v instanceof Date ? v.toISOString().slice(0, 10) : (v ?? "");
    }),
  );
  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Export");
    ws.addRow(columns.map((c) => c.header)).font = { bold: true };
    data.forEach((d) => ws.addRow(d));
    ws.columns.forEach((col) => (col.width = 22));
    const buf = await wb.xlsx.writeBuffer();
    return new Response(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      },
    });
  }
  // Prefix cells that start with formula characters to prevent CSV injection.
  const safe = data.map((r) => r.map((v) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v)));
  const csv = Papa.unparse({ fields: columns.map((c) => c.header), data: safe });
  return new Response("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}.csv"` },
  });
}

export async function parseUpload(file: File): Promise<Record<string, string>[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    if (ws.rowCount > 50_001 || ws.columnCount > 200) throw new Error("Spreadsheet is too large (max 50,000 rows, 200 columns)");
    const headers: string[] = [];
    const out: Record<string, string>[] = [];
    ws.eachRow((row, i) => {
      const vals = (row.values as unknown[]).slice(1).map(cellText);
      if (i === 1) headers.push(...vals.map((h) => h.trim()));
      // __row = the spreadsheet row number, so error messages point at the right line even after blank rows.
      else out.push({ ...Object.fromEntries(headers.map((h, j) => [h, vals[j] ?? ""])), __row: String(i) });
    });
    return out;
  }
  const text = await file.text();
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { header: false, skipEmptyLines: false });
  const [head = [], ...lines] = parsed.data;
  const headers = head.map((h) => String(h).trim());
  const out: Record<string, string>[] = [];
  lines.forEach((cells, idx) => {
    if (!cells.some((c) => String(c ?? "").trim() !== "")) return; // blank line
    out.push({ ...Object.fromEntries(headers.map((h, j) => [h, String(cells[j] ?? "")])), __row: String(idx + 2) });
  });
  return out;
}

/** Excel cell → text: dates as YYYY-MM-DD, formulas as their cached result, rich text / hyperlinks as plain text. */
function cellText(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown; hyperlink?: string; error?: string };
    if ("result" in o) return cellText(o.result);
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("");
    if (o.text != null) return cellText(o.text);
    if (o.hyperlink) return o.hyperlink;
    if (o.error) return "";
    return "";
  }
  return String(v);
}
