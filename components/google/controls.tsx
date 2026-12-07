"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RANGE_PRESETS } from "@/lib/google/ranges";

/** Date-range presets + custom range; writes ?range=&from=&to= and keeps other params. */
export function RangePicker({ range, from, to }: { range: string; from?: string; to?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [custom, setCustom] = useState(range === "custom");
  const go = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    Object.entries(patch).forEach(([k, v]) => (v ? p.set(k, v) : p.delete(k)));
    router.push(`${pathname}?${p}`);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <CalendarRange className="size-4 text-slate-400" />
      <select
        aria-label="Date range"
        value={custom ? "custom" : range}
        onChange={(e) => {
          if (e.target.value === "custom") setCustom(true);
          else {
            setCustom(false);
            go({ range: e.target.value, from: null, to: null });
          }
        }}
        className="h-9 rounded-lg border border-line bg-white px-2.5 text-sm shadow-sm"
      >
        {RANGE_PRESETS.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label}
          </option>
        ))}
      </select>
      {custom && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            go({ range: "custom", from: String(fd.get("from")), to: String(fd.get("to")) });
          }}
        >
          <input type="date" name="from" defaultValue={from} required aria-label="From" className="h-9 rounded-lg border border-line bg-white px-2 text-sm" />
          <span className="text-xs text-muted">to</span>
          <input type="date" name="to" defaultValue={to} required aria-label="To" className="h-9 rounded-lg border border-line bg-white px-2 text-sm" />
          <button className="h-9 rounded-lg bg-brand-600 px-3 text-sm font-medium text-white">Apply</button>
        </form>
      )}
    </div>
  );
}

/** Select that writes one query param (e.g. which GA4 property / GSC site / location to show). */
export function ParamSelect({ name, value, options, label }: { name: string; value?: string; options: { value: string; label: string }[]; label: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return (
    <select
      aria-label={label}
      value={value ?? ""}
      onChange={(e) => {
        const p = new URLSearchParams(sp.toString());
        if (e.target.value) p.set(name, e.target.value);
        else p.delete(name);
        p.delete("page");
        router.push(`${pathname}?${p}`);
      }}
      className="h-9 max-w-[320px] rounded-lg border border-line bg-white px-2.5 text-sm shadow-sm"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const AXIS = { fontSize: 11, fill: "#64748b" };
export function MultiLine({ data, lines, height = 260, reversedY }: { data: Record<string, string | number | null>[]; lines: { key: string; label: string; color: string; axis?: "left" | "right" }[]; height?: number; reversedY?: boolean }) {
  if (!data.length) return <p className="py-16 text-center text-sm text-muted">No data for this period</p>;
  const hasRight = lines.some((l) => l.axis === "right");
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ left: -10, right: hasRight ? 0 : 12, top: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis yAxisId="left" tick={AXIS} tickLine={false} axisLine={false} reversed={reversedY} allowDecimals={false} />
        {hasRight && <YAxis yAxisId="right" orientation="right" tick={AXIS} tickLine={false} axisLine={false} />}
        <Tooltip contentStyle={{ borderRadius: 10, border: "1px solid #e2e8f0", fontSize: 12 }} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
        {lines.map((l) => (
          <Line key={l.key} yAxisId={l.axis ?? "left"} type="monotone" dataKey={l.key} name={l.label} stroke={l.color} strokeWidth={2} dot={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
