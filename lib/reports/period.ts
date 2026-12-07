// Reporting periods (pure — unit-tested). Dates are UTC calendar days (Date at 00:00Z); ranges are inclusive.

export const PERIOD_KINDS = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "CUSTOM"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];
export type Period = { kind: PeriodKind; start: Date; end: Date; prevStart: Date; prevEnd: Date; days: number; label: string };

const DAY = 864e5;
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const key = (d: Date) => d.toISOString().slice(0, 10);
export const dayOf = (d: Date) => utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const span = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY) + 1;

/**
 * The last COMPLETE period of a kind before `now` (a report never mixes in a half-finished day/week/month), and the
 * period before it for comparison: the previous calendar unit for months/quarters/years, otherwise the same length.
 */
export function resolvePeriod(kind: PeriodKind, now = new Date(), custom?: { from?: Date | null; to?: Date | null }): Period {
  const today = dayOf(now);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  let start: Date, end: Date, prevStart: Date, prevEnd: Date, label: string;
  switch (kind) {
    case "DAILY":
      start = end = addDays(today, -1);
      prevStart = prevEnd = addDays(today, -2);
      label = key(start);
      break;
    case "WEEKLY": {
      const dow = (today.getUTCDay() + 6) % 7; // Monday = 0
      start = addDays(today, -dow - 7);
      end = addDays(start, 6);
      prevStart = addDays(start, -7);
      prevEnd = addDays(start, -1);
      label = `Week of ${key(start)}`;
      break;
    }
    case "MONTHLY":
      start = utc(y, m - 1, 1);
      end = utc(y, m, 0);
      prevStart = utc(y, m - 2, 1);
      prevEnd = utc(y, m - 1, 0);
      label = start.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
      break;
    case "QUARTERLY": {
      const q = Math.floor(m / 3);
      start = utc(y, (q - 1) * 3, 1);
      end = utc(y, q * 3, 0);
      prevStart = utc(y, (q - 2) * 3, 1);
      prevEnd = utc(y, (q - 1) * 3, 0);
      label = `Q${((q + 3) % 4) + 1} ${start.getUTCFullYear()}`;
      break;
    }
    case "YEARLY":
      start = utc(y - 1, 0, 1);
      end = utc(y - 1, 11, 31);
      prevStart = utc(y - 2, 0, 1);
      prevEnd = utc(y - 2, 11, 31);
      label = String(y - 1);
      break;
    default: {
      if (!custom?.from || !custom?.to) throw new Error("Choose a start and end date");
      start = dayOf(custom.from);
      end = dayOf(custom.to);
      if (end < start) throw new Error("The end date is before the start date");
      if (end > today) throw new Error("The end date can't be in the future");
      if (span(start, end) > 731) throw new Error("A custom period can be at most two years");
      const len = span(start, end);
      prevEnd = addDays(start, -1);
      prevStart = addDays(prevEnd, -(len - 1));
      label = `${key(start)} – ${key(end)}`;
    }
  }
  return { kind, start, end, prevStart, prevEnd, days: span(start, end), label };
}

/** Chart buckets: days up to ~2 months, then ISO weeks, then months. Returns bucket key for a date. */
export function bucketer(p: { start: Date; end: Date }) {
  const days = span(p.start, p.end);
  if (days <= 62) return { unit: "day" as const, of: (d: Date) => key(dayOf(d)) };
  if (days <= 190) return { unit: "week" as const, of: (d: Date) => key(addDays(dayOf(d), -((d.getUTCDay() + 6) % 7))) };
  return { unit: "month" as const, of: (d: Date) => key(d).slice(0, 7) };
}

/** Every bucket key in the period (so empty days/weeks show as 0 instead of disappearing). */
export function bucketKeys(p: { start: Date; end: Date }) {
  const b = bucketer(p);
  const out: string[] = [];
  for (let d = p.start; d <= p.end; d = addDays(d, 1)) {
    const k = b.of(d);
    if (out[out.length - 1] !== k) out.push(k);
  }
  return out;
}

/** Next run for a schedule: the morning (06:00 UTC) after the period it reports on has ended. */
export function nextRun(frequency: string, from = new Date(), intervalDays?: number | null) {
  const t = dayOf(from);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const at6 = (d: Date) => new Date(d.getTime() + 6 * 3600e3);
  switch (frequency) {
    case "WEEKLY":
      return at6(addDays(t, 7 - ((t.getUTCDay() + 6) % 7))); // next Monday
    case "MONTHLY":
      return at6(utc(y, m + 1, 1));
    case "QUARTERLY":
      return at6(utc(y, (Math.floor(m / 3) + 1) * 3, 1));
    case "YEARLY":
      return at6(utc(y + 1, 0, 1));
    default:
      return at6(addDays(t, Math.max(1, Math.min(intervalDays ?? 7, 366))));
  }
}

/** The period a schedule reports on when it runs. */
export function schedulePeriod(frequency: string, now = new Date(), intervalDays?: number | null): Period {
  if (frequency === "CUSTOM") {
    const end = addDays(dayOf(now), -1);
    return resolvePeriod("CUSTOM", now, { from: addDays(end, -((intervalDays ?? 7) - 1)), to: end });
  }
  return resolvePeriod(frequency as PeriodKind, now);
}

export const pctChange = (cur: number | null | undefined, prev: number | null | undefined) => (cur == null || prev == null || prev === 0 ? null : (cur - prev) / Math.abs(prev));
