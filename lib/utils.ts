import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNowStrict } from "date-fns";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

/*
 * Calendar dates (deadlines, start dates, joining dates) are stored as UTC midnight of the
 * chosen day and are always read back with UTC components, so they never shift by a day
 * across time zones. Timestamps (createdAt, completedAt…) use fmtDateTime in local time.
 */
const asCalendarDay = (d: Date) => new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/** Today's calendar day (local) expressed the way calendar dates are stored: UTC midnight. */
export const todayKey = (now = new Date()) => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
export const addDaysKey = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);

/** Parse a "YYYY-MM-DD" filter as local start (or end) of that day; invalid input → undefined (ignored). */
export function parseDay(s?: string | null, endOfDay = false): Date | undefined {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(`${s}T${endOfDay ? "23:59:59.999" : "00:00:00"}`);
  return isNaN(d.getTime()) ? undefined : d;
}

export const fmtDate =(d?: Date | string | null) => (d ? format(asCalendarDay(new Date(d)), "dd MMM yyyy") : "—");
export const fmtDateTime = (d?: Date | string | null) => (d ? format(new Date(d), "dd MMM yyyy, HH:mm") : "—");
export const timeAgo = (d: Date | string) => formatDistanceToNowStrict(new Date(d), { addSuffix: true });
/** Overdue = deadline day has fully passed (a task due today is not overdue yet). */
export const isOverdue = (due?: Date | string | null, status?: string) => !!due && status !== "COMPLETED" && new Date(due) < todayKey();
export const toInputDate = (d?: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

export const humanize = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

/** Build a querystring from current params with overrides (null/"" removes). */
export function qs(current: Record<string, string | string[] | undefined>, patch: Record<string, string | number | null | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) if (typeof v === "string" && v) p.set(k, v);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === "") p.delete(k);
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}
