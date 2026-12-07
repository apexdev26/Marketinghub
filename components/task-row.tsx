import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { Avatar, PriorityBadge, StatusBadge } from "@/components/ui";
import { cn, fmtDate, isOverdue } from "@/lib/utils";

type T = {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  company: { name: string };
  project: { name: string } | null;
  assignee: { fullName: string; avatarUrl: string | null } | null;
};

/** Compact list item used on dashboards. */
export function TaskListItem({ t }: { t: T }) {
  const late = isOverdue(t.dueDate, t.status);
  return (
    <Link href={`/tasks/${t.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{t.title}</p>
        <p className="truncate text-xs text-muted">
          {t.company.name}
          {t.project && ` · ${t.project.name}`}
        </p>
      </div>
      <div className="hidden shrink-0 items-center gap-2 sm:flex">
        <PriorityBadge priority={t.priority} />
        <StatusBadge status={t.status} />
      </div>
      <span className={cn("flex shrink-0 items-center gap-1 text-xs", late ? "font-medium text-rose-600" : "text-muted")}>
        <CalendarClock className="size-3.5" />
        {fmtDate(t.dueDate)}
      </span>
      {t.assignee && <Avatar name={t.assignee.fullName} src={t.assignee.avatarUrl} size={24} />}
    </Link>
  );
}
