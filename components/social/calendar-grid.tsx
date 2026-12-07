"use client";

import Link from "next/link";
import { useMemo } from "react";
import { cn } from "@/lib/utils";

export type CalPost = { id: string; title: string | null; caption: string | null; status: string; at: string; platform: string; accountName: string; assignee: string | null; media: number };

const DOT: Record<string, string> = {
  DRAFT: "bg-slate-400",
  PENDING_APPROVAL: "bg-violet-500",
  REJECTED: "bg-amber-500",
  APPROVED: "bg-sky-500",
  SCHEDULED: "bg-brand-600",
  PUBLISHING: "bg-sky-500",
  PUBLISHED: "bg-emerald-500",
  FAILED: "bg-rose-500",
};
export const STATUS_TEXT: Record<string, string> = { DRAFT: "Draft", PENDING_APPROVAL: "Awaiting approval", REJECTED: "Changes requested", APPROVED: "Approved", SCHEDULED: "Scheduled", PUBLISHING: "Publishing", PUBLISHED: "Published", FAILED: "Failed" };

/** Month grid rendered in the viewer's own time zone (posts are placed by their local publish/plan date). */
export function CalendarGrid({ month, posts }: { month: string; posts: CalPost[] }) {
  const [y, m] = month.split("-").map(Number);
  const days = useMemo(() => {
    const first = new Date(y, m - 1, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday first
    const start = new Date(y, m - 1, 1 - startOffset);
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [y, m]);
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const byDay = useMemo(() => {
    const map = new Map<string, CalPost[]>();
    for (const p of posts) {
      const k = key(new Date(p.at));
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => a.at.localeCompare(b.at));
    return map;
  }, [posts]);
  const today = key(new Date());
  const weeks = days[35].getMonth() === m - 1 ? 6 : 5;
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <div className="grid min-w-[760px] grid-cols-7 border-l border-t border-line">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="border-b border-r border-line bg-slate-50/70 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{d}</div>
        ))}
        {days.slice(0, weeks * 7).map((d) => {
          const list = byDay.get(key(d)) ?? [];
          const other = d.getMonth() !== m - 1;
          return (
            <div key={d.toISOString()} className={cn("min-h-28 border-b border-r border-line p-1.5", other && "bg-slate-50/50")}>
              <p className={cn("mb-1 text-xs", other ? "text-slate-300" : "text-muted", key(d) === today && "inline-flex size-5 items-center justify-center rounded-full bg-brand-600 font-semibold text-white")}>{d.getDate()}</p>
              <ul className="space-y-1">
                {list.slice(0, 4).map((p) => (
                  <li key={p.id}>
                    <Link href={`/social/posts/${p.id}`} title={`${STATUS_TEXT[p.status]} · ${p.accountName}${p.assignee ? ` · ${p.assignee}` : ""}`} className="flex items-center gap-1.5 rounded-md border border-line bg-white px-1.5 py-1 text-[11px] leading-tight shadow-sm hover:border-brand-300">
                      <span className={cn("size-2 shrink-0 rounded-full", DOT[p.status])} />
                      <span className="shrink-0 tabular-nums text-muted">{new Date(p.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                      <span className="truncate">{p.title ?? p.caption ?? "(no caption)"}</span>
                    </Link>
                  </li>
                ))}
                {list.length > 4 && <li className="px-1 text-[11px] text-muted">+{list.length - 4} more</li>}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function StatusLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-muted">
      {Object.entries(STATUS_TEXT).filter(([k]) => k !== "PUBLISHING").map(([k, v]) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className={cn("size-2 rounded-full", DOT[k])} /> {v}
        </span>
      ))}
    </div>
  );
}
