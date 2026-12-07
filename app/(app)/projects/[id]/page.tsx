import Link from "next/link";
import { notFound } from "next/navigation";
import { ListTodo } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getProject } from "@/lib/services/projects";
import { countTasks, listTasks } from "@/lib/services/tasks";
import { ApiError } from "@/lib/errors";
import { Avatar, Badge, Card, CardHeader, EmptyState, PageHeader, Progress, StatusBadge } from "@/components/ui";
import { ProjectFormButton } from "@/components/forms/project-form";
import { NewTaskButton } from "@/components/forms/task-form";
import { TaskListItem } from "@/components/task-row";
import { ArchiveProjectButton } from "./archive";
import { fmtDate } from "@/lib/utils";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const p = await getProject(user, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const [{ items: tasks, total }, done] = await Promise.all([
    listTasks(user, { projectId: id, sort: "due", take: 50 }),
    // Count over the whole project, not just the 50 tasks displayed.
    countTasks(user, { projectId: id, status: "COMPLETED" }),
  ]);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const canManage = user.role !== "MEMBER";

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Projects", href: "/projects" }, { label: p.company.name, href: `/companies/${p.company.id}` }]}
        title={p.name}
        description={
          <span className="flex items-center gap-2">
            <StatusBadge status={p.status} /> {p.website && <span className="text-xs">{p.website.url}</span>}
          </span>
        }
        actions={
          <>
            {canManage && <ArchiveProjectButton id={p.id} />}
            {canManage && (
              <ProjectFormButton
                variant="secondary"
                label="Edit project"
                initial={{ ...p, budget: p.budget?.toString() ?? null, assigneeIds: p.assignments.map((a) => a.user.id) }}
              />
            )}
            <NewTaskButton canAssign={can(user.role, "task.assign")} currentUserId={user.id} defaultCompanyId={p.companyId} label="Add task" />
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card className="p-5">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-medium">Overall progress</span>
              <span className="text-muted">
                {done}/{total} tasks · {pct}%
              </span>
            </div>
            <Progress value={pct} className="h-2" />
          </Card>
          <Card>
            <CardHeader title="Tasks" action={<Link href={`/tasks?projectId=${id}&companyId=${p.companyId}`} className="text-xs font-medium text-brand-600">Open in task list</Link>} />
            {tasks.length ? <div className="divide-y divide-line">{tasks.map((t) => <TaskListItem key={t.id} t={t} />)}</div> : <EmptyState icon={<ListTodo className="size-5" />} title="No tasks in this project yet" />}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Project details" />
            <dl className="space-y-3 p-5 text-sm">
              {[
                ["Start date", fmtDate(p.startDate)],
                ["Deadline", fmtDate(p.deadline)],
                ["Budget", p.budget != null ? `${p.currency} ${Number(p.budget).toLocaleString()}` : "—"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
              <div>
                <dt className="mb-1 text-muted">Target keywords</dt>
                <dd className="flex flex-wrap gap-1">{p.targetKeywords.length ? p.targetKeywords.map((k) => <Badge key={k} tone="indigo">{k}</Badge>) : "—"}</dd>
              </div>
              <div>
                <dt className="mb-1 text-muted">Target locations</dt>
                <dd className="flex flex-wrap gap-1">{p.targetLocations.length ? p.targetLocations.map((k) => <Badge key={k}>{k}</Badge>) : "—"}</dd>
              </div>
              <div>
                <dt className="mb-1 text-muted">Objectives</dt>
                <dd className="whitespace-pre-wrap text-slate-700">{p.objectives || "—"}</dd>
              </div>
              <div>
                <dt className="mb-1 text-muted">Performance targets</dt>
                <dd className="whitespace-pre-wrap text-slate-700">{p.performanceTargets || "—"}</dd>
              </div>
            </dl>
          </Card>
          <Card>
            <CardHeader title={`Assigned team (${p.assignments.length})`} />
            {p.assignments.length ? (
              <ul className="divide-y divide-line">
                {p.assignments.map(({ user: u }) => (
                  <li key={u.id} className="flex items-center gap-3 px-5 py-2.5">
                    <Avatar name={u.fullName} src={u.avatarUrl} size={28} />
                    <div className="min-w-0">
                      <Link href={`/users/${u.id}`} className="text-sm font-medium hover:text-brand-600">
                        {u.fullName}
                      </Link>
                      <p className="truncate text-xs text-muted">{u.designation ?? u.email}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">Nobody assigned yet.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
