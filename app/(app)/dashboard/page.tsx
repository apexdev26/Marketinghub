import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FolderKanban,
  Globe2,
  Link2,
  ListTodo,
  MapPin,
  PenLine,
  Sparkles,
  Users,
} from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getDashboard } from "@/lib/services/dashboard";
import { getActiveCompanyId } from "@/lib/context";
import { userTaskStats } from "@/lib/services/users";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, Progress } from "@/components/ui";
import { Kpi } from "@/components/kpi";
import { StackedBars, StatusDonut, TrendChart } from "@/components/charts";
import { TaskListItem } from "@/components/task-row";
import { fmtDate, timeAgo } from "@/lib/utils";
import { db } from "@/lib/db";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const d = await getDashboard(user, companyId);
  const company = companyId ? await db.company.findUnique({ where: { id: companyId }, select: { name: true } }) : null;
  const c = d.counts;
  const greeting = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 17 ? "Good afternoon" : "Good evening";
  const isMember = d.role === "MEMBER";
  const myStats = isMember ? await userTaskStats(user.id, companyId ? [companyId] : undefined) : null;

  return (
    <>
      <PageHeader
        title={`${greeting}, ${user.fullName.split(" ")[0]}`}
        description={company ? `Showing ${company.name}` : isMember ? "Here's what's on your plate." : d.role === "SUPER_ADMIN" ? "Overview across every company." : "Overview of your assigned companies."}
        actions={<LinkButton href="/tasks?new=1">New task</LinkButton>}
      />

      {/* KPI row */}
      {isMember ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="My companies" value={c.companies} icon={Building2} href="/companies" />
          <Kpi label="My projects" value={c.activeProjects} icon={FolderKanban} accent="sky" href="/projects" />
          <Kpi label="To do" value={myStats!.pending} icon={ListTodo} accent="slate" hint="Not started or needs revision" href="/tasks?view=mine&status=NOT_STARTED,REVISION_REQUIRED" />
          <Kpi label="In progress" value={myStats!.inProgress} icon={Clock} accent="sky" href="/tasks?view=mine&status=IN_PROGRESS" />
          <Kpi label="Awaiting approval" value={myStats!.underReview} icon={ClipboardCheck} accent="violet" href="/tasks?view=mine&status=UNDER_REVIEW" />
          <Kpi label="Completed" value={myStats!.completed} icon={CheckCircle2} accent="green" hint={myStats!.onTimeRate != null ? `${myStats!.onTimeRate}% on time` : undefined} />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label={d.role === "SUPER_ADMIN" ? "Total companies" : "Assigned companies"} value={c.companies} icon={Building2} href="/companies" />
            <Kpi label="Websites" value={c.websites} icon={Globe2} accent="sky" />
            <Kpi label="Active projects" value={c.activeProjects} icon={FolderKanban} accent="violet" href="/projects?status=ACTIVE" />
            <Kpi label={d.role === "SUPER_ADMIN" ? "Employees" : "Team members"} value={c.employees} icon={Users} accent="slate" href="/users" />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Kpi label="Total tasks" value={c.totalTasks} icon={ListTodo} href="/tasks" />
            <Kpi label="Completed" value={c.completed} icon={CheckCircle2} accent="green" href="/tasks?status=COMPLETED" />
            <Kpi label="Pending" value={c.pending} icon={Clock} accent="sky" hint="Open, not yet submitted" href="/tasks?status=NOT_STARTED,IN_PROGRESS,REVISION_REQUIRED" />
            <Kpi label="Pending approvals" value={c.underReview} icon={ClipboardCheck} accent="violet" href="/approvals" />
            <Kpi label="Overdue" value={c.overdue} icon={AlertTriangle} accent="red" href="/tasks?view=overdue" />
          </div>
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Task activity" description="Created vs completed, last 14 days" />
          <div className="p-4">
            <TrendChart data={d.trend} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Status breakdown" />
          <div className="p-5">
            <StatusDonut counts={d.statusCount as Record<string, number>} />
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        {isMember ? (
          <Card>
            <CardHeader title="Today's focus" description="Due today, overdue, or in progress" action={<Link href="/tasks?view=mine" className="text-xs font-medium text-brand-600">All my tasks</Link>} />
            {d.today.length ? <div className="divide-y divide-line">{d.today.map((t) => <TaskListItem key={t.id} t={t} />)}</div> : <EmptyState icon={<CheckCircle2 className="size-5" />} title="Nothing urgent today" description="Enjoy the calm — or pick something from your backlog." />}
          </Card>
        ) : (
          <Card>
            <CardHeader title="Pending approvals" description="Work submitted for review" action={<Link href="/approvals" className="text-xs font-medium text-brand-600">Review queue</Link>} />
            {d.pendingApprovals.length ? <div className="divide-y divide-line">{d.pendingApprovals.map((t) => <TaskListItem key={t.id} t={t} />)}</div> : <EmptyState icon={<ClipboardCheck className="size-5" />} title="No approvals waiting" />}
          </Card>
        )}
        <Card>
          <CardHeader title="Upcoming deadlines" description="Next 7 days" />
          {d.upcoming.length ? <div className="divide-y divide-line">{d.upcoming.map((t) => <TaskListItem key={t.id} t={t} />)}</div> : <EmptyState icon={<Clock className="size-5" />} title="No deadlines this week" />}
        </Card>
      </div>

      {!isMember && (
        <div className="mt-6 grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader title="Employee productivity" description="Completed in last 30 days vs open workload" />
            <div className="p-4">
              <StackedBars
                data={d.productivity.map((p) => ({ name: p.name, completed: p.completed, open: p.open - p.overdue, overdue: p.overdue }))}
                keys={[
                  { key: "completed", label: "Completed (30d)", color: "#10b981" },
                  { key: "open", label: "Open", color: "#6366f1" },
                  { key: "overdue", label: "Overdue", color: "#f43f5e" },
                ]}
                height={Math.max(220, d.productivity.length * 34)}
              />
            </div>
          </Card>
          <Card>
            <CardHeader title="Company performance" description="Task completion by company" />
            {d.companyPerformance.length ? (
              <ul className="divide-y divide-line">
                {d.companyPerformance.map((cp) => (
                  <li key={cp.id} className="px-5 py-3">
                    <div className="mb-1.5 flex items-center justify-between text-sm">
                      <Link href={`/companies/${cp.id}`} className="font-medium hover:text-brand-600">{cp.name}</Link>
                      <span className="text-xs text-muted">
                        {cp.completed}/{cp.total} done · {cp.open} open
                      </span>
                    </div>
                    <Progress value={cp.rate} />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No task data yet" />
            )}
          </Card>
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Project progress" action={<Link href="/projects" className="text-xs font-medium text-brand-600">All projects</Link>} />
          {d.projectProgress.length ? (
            <ul className="divide-y divide-line">
              {d.projectProgress.map((p) => (
                <li key={p.id} className="flex items-center gap-4 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/projects/${p.id}`} className="block truncate text-sm font-medium hover:text-brand-600">{p.name}</Link>
                    <p className="truncate text-xs text-muted">
                      {p.company.name} · Deadline {fmtDate(p.deadline)}
                    </p>
                  </div>
                  <div className="w-40">
                    <Progress value={p.pct} />
                    <p className="mt-1 text-right text-[11px] text-muted">
                      {p.pct}% · {p.done}/{p.total} tasks
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<FolderKanban className="size-5" />} title="No active projects" />
          )}
        </Card>
        <Card>
          <CardHeader title="Marketing activity" description="Live counts from SEO modules" />
          <ul className="divide-y divide-line text-sm">
            {[
              { icon: Link2, label: "Backlinks built (published/verified)", v: c.backlinks },
              { icon: PenLine, label: "Guest posts published", v: c.guestPosts },
              { icon: MapPin, label: "Citation submissions", v: c.citations },
              { icon: Sparkles, label: "AEO prompts tracked", v: c.aeoPrompts },
            ].map((r) => (
              <li key={r.label} className="flex items-center gap-3 px-5 py-3">
                <r.icon className="size-4 text-slate-400" />
                <span className="flex-1 text-slate-600">{r.label}</span>
                <span className="font-semibold">{r.v}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-5 py-3 text-[11px] text-muted">Organic traffic and ad spend appear here once GA4 and ad accounts are connected (Phases 3–4).</p>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Recent activity" action={<Link href="/activity" className="text-xs font-medium text-brand-600">Audit log</Link>} />
        {d.recentActivity.length ? (
          <ul className="divide-y divide-line">
            {d.recentActivity.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span className="font-medium">{a.user?.fullName ?? "System"}</span>
                <span className="flex-1 truncate text-slate-600">{a.summary ?? a.action}</span>
                <span className="shrink-0 text-xs text-muted">{timeAgo(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No activity yet" />
        )}
      </Card>
    </>
  );
}
