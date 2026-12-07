import Link from "next/link";
import { Bell } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { pageParams } from "@/lib/api";
import { db } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Pagination } from "@/components/ui";
import { cn, humanize, qs, timeAgo } from "@/lib/utils";
import { MarkAllRead } from "./mark-all";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const { page, pageSize, skip, take } = pageParams(sp, 25);
  const where = { userId: user.id, ...(sp.unread === "1" ? { readAt: null } : {}) };
  const [items, total, unread] = await Promise.all([
    db.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, include: { company: { select: { name: true } } } }),
    db.notification.count({ where }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return (
    <>
      <PageHeader title="Notifications" description={`${unread} unread`} actions={unread > 0 && <MarkAllRead />} />
      <div className="mb-4 flex gap-1">
        {[
          ["", "All"],
          ["1", "Unread"],
        ].map(([v, l]) => (
          <Link key={v} href={`/notifications${v ? "?unread=1" : ""}`} className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", (sp.unread ?? "") === v ? "bg-white text-brand-700 shadow-card ring-1 ring-line" : "text-slate-500")}>
            {l}
          </Link>
        ))}
      </div>
      <Card>
        {items.length ? (
          <>
            <ul className="divide-y divide-line">
              {items.map((n) => (
                <li key={n.id} className={cn("flex items-start gap-3 px-5 py-3.5", !n.readAt && "bg-brand-50/40")}>
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-brand-600")} />
                  <div className="min-w-0 flex-1">
                    {n.link ? (
                      <Link href={n.link} className="text-sm font-medium hover:text-brand-600">
                        {n.title}
                      </Link>
                    ) : (
                      <p className="text-sm font-medium">{n.title}</p>
                    )}
                    {n.body && <p className="mt-0.5 text-sm text-slate-600">{n.body}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <Badge>{humanize(n.type)}</Badge>
                      {n.company && <span>{n.company.name}</span>}
                      <span>{timeAgo(n.createdAt)}</span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/notifications${qs(sp, { page: p })}`} />
          </>
        ) : (
          <EmptyState icon={<Bell className="size-5" />} title="No notifications" description="Task assignments, deadline reminders, approvals and alerts appear here." />
        )}
      </Card>
    </>
  );
}
