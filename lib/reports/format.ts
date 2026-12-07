// Value formatting shared by the report page and the PDF / Excel / CSV exports (pure).
import type { Kpi, Unit } from "./catalogue";
import { pctChange } from "./period";

export function fmtValue(v: number | string | null | undefined, unit?: Unit, currency?: string) {
  if (v == null || v === "") return "—";
  if (typeof v === "string") return v;
  switch (unit) {
    case "pct":
      return `${(v * 100).toFixed(1)}%`;
    case "money":
      return currency ? new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 2 }).format(v) : v.toLocaleString("en", { maximumFractionDigits: 2 });
    case "dec":
    case "pos":
      return v.toLocaleString("en", { maximumFractionDigits: 2 });
    default:
      return Math.round(v).toLocaleString("en");
  }
}

/** "+12.5%" / "−3.0%" or a point difference for percentages and positions; null when not comparable. */
export function fmtChange(k: Pick<Kpi, "value" | "prev" | "unit">) {
  if (k.value == null || k.prev == null) return null;
  if (k.unit === "pct") {
    const d = (k.value - k.prev) * 100;
    return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts`;
  }
  if (k.unit === "pos") {
    const d = k.value - k.prev;
    return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}`;
  }
  const c = pctChange(k.value, k.prev);
  return c == null ? (k.prev === 0 && k.value > 0 ? "new" : null) : `${c >= 0 ? "+" : "−"}${Math.abs(c * 100).toFixed(1)}%`;
}

/** Is the change good? (lower is better for costs, positions, losses…) — null when flat/unknown. */
export function changeIsGood(k: Pick<Kpi, "value" | "prev" | "invert">) {
  if (k.value == null || k.prev == null || k.value === k.prev) return null;
  return (k.value > k.prev) !== !!k.invert;
}
