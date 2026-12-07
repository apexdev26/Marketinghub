import Link from "next/link";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock, ListTodo, Timer } from "lucide-react";
import type { getUserProfile } from "@/lib/services/users";
import { Avatar, Badge, Card, CardHeader, RoleBadge, StatusBadge } from "@/components/ui";
import { Kpi } from "@/components/kpi";
import { StatusDonut } from "@/components/charts";
import { fmtDate, timeAgo } from "@/lib/utils";

export function UserProfileView({ u, actions }: { u: Awaited<ReturnType<typeof getUserProfile>>; actions?: React.ReactNode }) {
  const s = u.stats;
  return (
    <>
      <Card className="mb-6 p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <Avatar name={u.fullName} src={u.avatarUrl} size={72} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold">{u.fullName}</h1>
              <RoleBadge role={u.role} />
              {u.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}
              {!u.emailVerifiedAt && <Badge tone="amber">Email not verified</Badge>}
            </div>
            <p className="mt-0.5 text-sm text-muted">
              {[u.designation, u.department].filter(Boolean).join(" · ") || "—"}
            </p>
            <div className="mt-3 grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <span>
                <span className="text-muted">Email:</span> {u.email}
              </span>
              <span>
                <span className="text-muted">Phone:</span> {u.phone ?? "—"}
              </span>
              <span>
                <span className="text-muted">Reports to:</span> {u.reportingManager ? <Link className="hover:text-brand-600" href={`/users/${u.reportingManager.id}`}>{u.reportingManager.fullName}</Link> : "—"}
              </span>
              <span>
                <span className="text-muted">Joined:</span> {fmtDate(u.joiningDate)}
              </span>
              <span>
                <span className="text-muted">Last login:</span> {u.lastLoginAt ? timeAgo(u.lastLoginAt) : "Never"}
              </span>
            </div>
          </div>
          {actions && <div className="flex gap-2">{actions}</div>}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Completed" value={s.completed} icon={CheckCircle2} accent="green" />
        <Kpi label="To do" value={s.pending} icon={ListTodo} accent="slate" hint="Not started or needs revision" />
        <Kpi label="In progress" value={s.inProgress} icon={Clock} accent="sky" />
        <Kpi label="Awaiting approval" value={s.underReview} icon={ClipboardCheck} accent="violet" />
        <Kpi label="Overdue" value={s.overdue} icon={AlertTriangle} accent="red" />
        <Kpi label="On-time rate" value={s.onTimeRate != null ? `${s.onTimeRate}%` : "—"} icon={Timer} hint={`Completed work: ${s.actualHours}h actual / ${s.estimatedHours}h est.`} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Task status" />
          <div className="p-5">
            <StatusDonut counts={{ NOT_STARTED: s.notStarted, IN_PROGRESS: s.inProgress, UNDER_REVIEW: s.underReview, REVISION_REQUIRED: s.revision, COMPLETED: s.completed }} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Assigned companies" />
          <ul className="divide-y divide-line text-sm">
            {u.role === "SUPER_ADMIN" && <li className="px-5 py-2.5 text-muted">Super admins can access all companies.</li>}
            {u.companyMemberships.map(({ company }) => (
              <li key={company.id} className="px-5 py-2.5">
                <Link href={`/companies/${company.id}`} className="hover:text-brand-600">
                  {company.name}
                </Link>
              </li>
            ))}
            {u.role !== "SUPER_ADMIN" && !u.companyMemberships.length && <li className="px-5 py-2.5 text-muted">None</li>}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Assigned projects" />
          <ul className="divide-y divide-line text-sm">
            {u.projectAssignments.map(({ project }) => (
              <li key={project.id} className="flex items-center justify-between gap-2 px-5 py-2.5">
                <span className="min-w-0">
                  <Link href={`/projects/${project.id}`} className="block truncate hover:text-brand-600">
                    {project.name}
                  </Link>
                  <span className="text-xs text-muted">{project.company.name}</span>
                </span>
                <StatusBadge status={project.status} />
              </li>
            ))}
            {!u.projectAssignments.length && <li className="px-5 py-2.5 text-muted">None</li>}
          </ul>
        </Card>
      </div>
      <p className="mt-4 text-sm">
        <Link href={`/tasks?assigneeId=${u.id}`} className="font-medium text-brand-600 hover:underline">
          View all tasks assigned to {u.fullName.split(" ")[0]} →
        </Link>
      </p>
    </>
  );
}
