import { cn } from "@/lib/utils";

export function ScoreBadge({ score, size = "sm" }: { score: number | null; size?: "sm" | "lg" }) {
  if (score == null) return <span className="text-slate-400">—</span>;
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-full font-semibold",
        size === "lg" ? "size-20 border-[6px] text-2xl" : "size-9 border-[3px] text-xs",
        score >= 80 ? "border-emerald-400 text-emerald-700" : score >= 50 ? "border-amber-400 text-amber-700" : "border-rose-400 text-rose-700",
      )}
    >
      {score}
    </span>
  );
}
