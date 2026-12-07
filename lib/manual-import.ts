// Small helpers for manual CSV/XLSX imports (header matching, strict dates and numbers).
import { parseNumberish } from "@/lib/seo/records";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Value of the column for the first of `names` (in the given priority order) that the file has —
 * case/spacing/punctuation-insensitive. Priority matters: "Nofollow" must win over a generic "Type" column.
 */
export const col = (row: Record<string, string>, ...names: string[]) => {
  const keys = Object.keys(row).filter((h) => h !== "__row");
  for (const x of names) {
    const k = keys.find((h) => norm(h) === norm(x));
    if (k) return row[k]?.trim() ?? "";
  }
  return "";
};
export const hasCol = (rows: Record<string, string>[], ...names: string[]) => !!rows[0] && Object.keys(rows[0]).some((h) => names.some((x) => norm(h) === norm(x)));

export function dateCell(v: string) {
  const m = v.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
  if (!m) throw new Error(`Date "${v}" must be YYYY-MM-DD`);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCDate() !== +m[3] || d.getUTCMonth() !== +m[2] - 1) throw new Error(`Date "${v}" doesn't exist`);
  return d;
}

export function numCell(v: string, label: string, opts: { int?: boolean; min?: number } = {}) {
  if (v === "") return null;
  const x = parseNumberish(v);
  if (typeof x !== "number" || Number.isNaN(x)) throw new Error(`${label} "${v}" is not a number`);
  if (x < (opts.min ?? 0)) throw new Error(`${label} can't be negative`);
  return opts.int ? Math.round(x) : x;
}

export type ImportResult = { valid: number; failed: number; errors: { row: number; message: string }[]; imported?: number };
