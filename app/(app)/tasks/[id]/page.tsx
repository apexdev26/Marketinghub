import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getTask } from "@/lib/services/tasks";
import { ApiError } from "@/lib/errors";
import { Avatar, Card, CardHeader, PageHeader, PriorityBadge, Progress, StatusBadge } from "@/components/ui";
import { Attachments, CommentBox, CommentItem, TaskActions } from "./task-client";
import { fmtDate, fmtDateTime, humanize, isOverdue, timeAgo } from "@/lib/utils";

export const metadata = { title: "Task" };

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const task = await getTask(user, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const isManager = can(user.role, "task.assign");
  const isOwner = task.assigneeId === user.id || task.createdById === user.id;
  const late = isOverdue(task.dueDate, task.status);

  const fields: [string, React.ReactNode][] = [
    ["Company", <Link key="c" href={`/companies/${task.company.id}`} className="hover:text-brand-600">{task.company.name}</Link>],
    ["Project", task.project ? <Link key="p" href={`/projects/${task.project.id}`} className="hover:text-brand-600">{task.project.name}</Link> : "—"],
    ["Category", task.category ?? "—"],
    ["Assigned to", task.assignee ? <span key="a" className="flex items-center gap-2"><Avatar name={task.assignee.fullName} src={task.assignee.avatarUrl} size={22} />{task.assignee.fullName}</span> : "Unassigned"],
    ["Reviewer", task.reviewer?.fullName ?? "Company manager"],
    ["Created by", task.createdBy.fullName],
    ["Start date", fmtDate(task.startDate)],
    ["Deadline", <span key="d" className={late ? "font-medium text-rose-600" : ""}>{fmtDate(task.dueDate)}{late && " (overdue)"}</span>],
    ["Estimated time", task.estimatedHours != null ? `${task.estimatedHours} h` : "—"],
    ["Actual time", task.actualHours != null ? `${task.actualHours} h` : "—"],
    ["Submitted", fmtDateTime(task.submittedAt)],
    ["Completed", fmtDateTime(task.completedAt)],
  ];

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Tasks", href: "/tasks" }, { label: task.company.name }]}
        title={task.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            <span className="text-xs">Updated {timeAgo(task.updatedAt)}</span>
          </span>
        }
      />

      {task.status === "REVISION_REQUIRED" && task.reviewNote && (
        <div className="mb-5 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">Revision requested{task.reviewer && ` by ${task.reviewer.fullName}`}</p>
            <p className="mt-0.5 whitespace-pre-wrap">{task.reviewNote}</p>
          </div>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card className="p-5">
            <TaskActions
              key={task.updatedAt.toISOString()} /* re-initialise local state (progress slider) after every server update */
              task={{ ...task, id: task.id }}
              perms={{ isManager, isOwner, canDelete: can(user.role, "task.delete"), userId: user.id }}
            />
            <div className="mt-5 border-t border-line pt-5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Description</h3>
              {task.description ? <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{task.description}</p> : <p className="text-sm text-muted">No description.</p>}
            </div>
          </Card>

          <Card>
            <CardHeader title="Files & deliverables" description="Documents, screenshots and proof of work" />
            <div className="p-5">
              <Attachments taskId={task.id} items={task.attachments} canUpload={isManager || isOwner} userId={user.id} isManager={isManager} />
            </div>
          </Card>

          <Card>
            <CardHeader title={`Comments (${task.comments.length})`} />
            <div className="space-y-5 p-5">
              {task.comments.length > 0 && <ul className="space-y-4">{task.comments.map((c) => <CommentItem key={c.id} c={c} />)}</ul>}
              <CommentBox taskId={task.id} />
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Details" />
            <div className="px-5 py-4">
              <div className="mb-4">
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-muted">Progress</span>
                  <span className="font-medium">{task.progress}%</span>
                </div>
                <Progress value={task.progress} />
              </div>
              <dl className="space-y-2.5 text-sm">
                {fields.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="shrink-0 text-muted">{k}</dt>
                    <dd className="text-right font-medium text-slate-700">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Card>
          <Card>
            <CardHeader title="Activity history" />
            <ol className="max-h-[420px] space-y-3 overflow-y-auto px-5 py-4 scrollbar-thin">
              {task.activities.map((a) => (
                <li key={a.id} className="relative border-l-2 border-line pl-4 text-xs">
                  <span className="absolute -left-[5px] top-1 size-2 rounded-full bg-brand-400" />
                  <p>
                    <span className="font-semibold">{a.user.fullName}</span> <span className="text-slate-600">{a.action}</span>
                    {a.toValue && (
                      <>
                        {a.fromValue && <span className="text-muted"> from {fmtVal(a.fromValue)}</span>}
                        <span className="text-muted"> to </span>
                        <span className="font-medium">{fmtVal(a.toValue)}</span>
                      </>
                    )}
                  </p>
                  <p className="text-muted">{fmtDateTime(a.createdAt)}</p>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

function fmtVal(v: string) {
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return fmtDate(v);
  if (/^[A-Z_]+$/.test(v)) return humanize(v);
  return v.length > 60 ? v.slice(0, 60) + "…" : v;
}
