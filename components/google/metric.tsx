import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** % change vs previous period. `invert` for metrics where lower is better (e.g. average position). */
export function Delta({ cur, prev, invert, abs }: { cur: number; prev: number | null | undefined; invert?: boolean; abs?: boolean }) {
  if (prev == null) return <span className="text-[11px] text-slate-400">—</span>;
  if (!prev && !cur) return <span className="text-[11px] text-slate-400">—</span>;
  if (!prev) return <span className="text-[11px] text-slate-400">new</span>;
  const diff = abs ? cur - prev : ((cur - prev) / prev) * 100;
  if (Math.abs(diff) < 0.05) return <span className="text-[11px] text-slate-400">±0</span>;
  const good = invert ? diff < 0 : diff > 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[11px] font-medium", good ? "text-emerald-600" : "text-rose-600")}>
      {diff > 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
      {abs ? Math.abs(diff).toFixed(1) : `${Math.abs(diff).toFixed(1)}%`}
    </span>
  );
}

export function MetricCard({ label, value, cur, prev, invert, abs, hint }: { label: string; value: string; cur: number; prev: number | null | undefined; invert?: boolean; abs?: boolean; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4 shadow-card">
      <p className="truncate text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
        {prev == null ? (
          "no comparison (not enough history)"
        ) : (
          <>
            <Delta cur={cur} prev={prev} invert={invert} abs={abs} /> vs previous period
          </>
        )}
      </p>
      {hint && <p className="mt-1 text-[10px] text-amber-700">{hint}</p>}
    </div>
  );
}

/** Data-source label incl. "disconnected" for API sources that no longer sync. */
export function SourceLabel({ source }: { source: string }) {
  if (source === "API_STALE")
    return (
      <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200" title="Collected from the API before the connection was removed; no longer updated">
        API data · disconnected (not updating)
      </span>
    );
  const map: Record<string, [string, string]> = { API: ["Live API", "bg-emerald-50 text-emerald-700 ring-emerald-200"], MANUAL: ["Manual entry", "bg-sky-50 text-sky-700 ring-sky-200"], ESTIMATE: ["Estimate", "bg-amber-50 text-amber-800 ring-amber-200"] };
  const [t, c] = map[source] ?? [source, "bg-slate-100 text-slate-700 ring-slate-200"];
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${c}`}>{t}</span>;
}

export const fmtInt =(n: number) => Math.round(n).toLocaleString();
export const fmtPct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;
export const fmtDur = (sec: number) => {
  const s = Math.round(sec);
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
};
