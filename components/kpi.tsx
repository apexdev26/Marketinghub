import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const accents = {
  indigo: "bg-brand-50 text-brand-600",
  green: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  red: "bg-rose-50 text-rose-600",
  sky: "bg-sky-50 text-sky-600",
  violet: "bg-violet-50 text-violet-600",
  slate: "bg-slate-100 text-slate-600",
};

export function Kpi({ label, value, icon: Icon, accent = "indigo", hint, href }: { label: string; value: number | string; icon: LucideIcon; accent?: keyof typeof accents; hint?: string; href?: string }) {
  const body = (
    <div className={cn("flex items-start gap-3 rounded-xl border border-line bg-white p-4 shadow-card transition-shadow", href && "hover:shadow-md")}>
      <span className={cn("rounded-lg p-2", accents[accent])}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-muted">{label}</p>
        <p className="mt-0.5 text-2xl font-semibold tracking-tight text-ink">{typeof value === "number" ? value.toLocaleString() : value}</p>
        {hint && <p className="mt-0.5 truncate text-[11px] text-slate-400">{hint}</p>}
      </div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
