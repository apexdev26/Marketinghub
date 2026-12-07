// Date range presets (calendar days, UTC-midnight convention) + the equal-length previous period.
import { addDaysKey, todayKey } from "@/lib/utils";

export const RANGE_PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7d", label: "Last 7 days" },
  { key: "28d", label: "Last 28 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "custom", label: "Custom range" },
] as const;

export type DateRange = { key: string; label: string; start: Date; end: Date; prevStart: Date; prevEnd: Date; days: number; partial: boolean };

const parse = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : null);
export const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Today's calendar day in an IANA time zone (e.g. a GA4 property's reporting zone), as UTC midnight. */
export function todayIn(timeZone?: string | null, at?: Date): Date {
  if (at && !timeZone) return new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`);
  if (!timeZone) return todayKey();
  try {
    const s = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at ?? new Date());
    return new Date(`${s}T00:00:00.000Z`);
  } catch {
    return todayKey();
  }
}

/**
 * Resolve a preset into calendar days.
 *  - `today`: the current day (data for it is partial).
 *  - `lastComplete`: the last day with complete data. "Last N days" presets end here, like GA4's own UI
 *    (for Search Console pass the latest date that actually has data — it lags 2–3 days).
 */
export function resolveRange(sp: { range?: string; from?: string; to?: string }, defaultKey = "28d", opts: { today?: Date; lastComplete?: Date } = {}): DateRange {
  const today = opts.today ?? todayKey();
  const last = opts.lastComplete ?? addDaysKey(today, -1);
  const key = RANGE_PRESETS.some((p) => p.key === sp.range) ? sp.range! : defaultKey;
  const lastN = (n: number) => ({ start: addDaysKey(last, -(n - 1)), end: last });
  let r: { start: Date; end: Date };
  switch (key) {
    case "today":
      r = { start: today, end: today };
      break;
    case "yesterday":
      r = { start: last, end: last };
      break;
    case "7d":
      r = lastN(7);
      break;
    case "30d":
      r = lastN(30);
      break;
    case "90d":
      r = lastN(90);
      break;
    case "this_month":
      r = { start: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), end: today };
      break;
    case "last_month":
      r = { start: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)), end: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0)) };
      break;
    case "custom": {
      const f = parse(sp.from);
      const t0 = parse(sp.to);
      const t = t0 && t0 > today ? today : t0;
      // Valid only when both dates exist, start ≤ end after clamping to today (no future ranges), and ≤ 2 years.
      if (f && t && f <= t && (t.getTime() - f.getTime()) / 864e5 <= 730) {
        r = { start: f, end: t };
        break;
      }
      r = lastN(28);
      break;
    }
    default:
      r = lastN(28);
  }
  const days = Math.round((r.end.getTime() - r.start.getTime()) / 864e5) + 1;
  const prevEnd = addDaysKey(r.start, -1);
  const prevStart = addDaysKey(prevEnd, -(days - 1));
  const partial = r.end > last;
  const base = key === "custom" ? `${ymd(r.start)} → ${ymd(r.end)}` : (RANGE_PRESETS.find((p) => p.key === key)!.label as string);
  return { key, label: partial ? `${base} (latest day partial)` : base, start: r.start, end: r.end, prevStart, prevEnd, days, partial };
}

export const pctChange = (cur: number, prev: number) => (prev ? ((cur - prev) / prev) * 100 : cur ? null : 0);
