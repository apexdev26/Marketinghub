import Link from "next/link";
import { CalendarClock, Download, ListTodo, MessageSquare, Paperclip } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getActiveCompanyId } from "@/lib/context";
import { listTasks, type TaskFilters } from "@/lib/services/tasks";
import { pageParams } from "@/lib/api";
import { db } from "@/lib/db";
import { companyWhere, getScope, projectWhere } from "@/lib/auth/scope";
import { Avatar, Card, EmptyState, PageHeader, Pagination, PriorityBadge, Progress, StatusBadge, Table, Td, Th, buttonClass } from "@/components/ui";
import { FilterBar, FilterSelect } from "@/components/filter-bar";
import { NewTaskButton } from "@/components/forms/task-form";
import { PRIORITIES, TASK_CATEGORIES, TASK_STATUSES } from "@/lib/validation";
import { cn, fmtDate, humanize, isOverdue, qs } from "@/lib/utils";

export const metadata = { title: "Tasks" };

type SP = Record<string, string | undefined>;

const VIEWS = [
  { key: "", label: "All tasks" },
  { key: "mine", label: "My tasks" },
  { key: "overdue", label: "Overdue" },
  { key: "review", label: "Under review" },
];

export default async function TasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const scope = await getScope(user);
  const activeCompany = await getActiveCompanyId(user);
  // "all" is an explicit choice that overrides the top-bar company; no param means "use the top-bar company".
  const companyId = sp.companyId === "all" ? undefined : (sp.companyId ?? activeCompany);
  const { page, pageSize, skip, take } = pageParams(sp);
  const filters: TaskFilters = { ...sp, companyId, view: sp.view as TaskFilters["view"], skip, take };
  const [{ items, total }, companies, projects, members] = await Promise.all([
    listTasks(user, filters),
    db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.project.findMany({ where: { AND: [projectWhere(scope), ...(companyId ? [{ companyId }] : [])] }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    user.role === "MEMBER" ? Promise.resolve([]) : db.user.findMany({ where: { isActive: true, ...(scope.all ? {} : { companyMemberships: { some: { companyId: { in: scope.companyIds } } } }) }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }),
  ]);
  const exportQs = qs(sp, { page: null, companyId });

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Plan, assign and track marketing work across companies."
        actions={
          <>
            <a href={`/api/v1/tasks${exportQs}${exportQs ? "&" : "?"}format=csv`} className={buttonClass("secondary")}>
              <Download className="size-4" /> CSV
            </a>
            <a href={`/api/v1/tasks${exportQs}${exportQs ? "&" : "?"}format=xlsx`} className={buttonClass("secondary")}>
              <Download className="size-4" /> Excel
            </a>
            <NewTaskButton canAssign={can(user.role, "task.assign")} currentUserId={user.id} defaultCompanyId={companyId} autoOpen={sp.new === "1"} prefill={sp.new === "1" && (sp.title || sp.category) ? { companyId: (sp.companyId as string | undefined) ?? companyId, title: (sp.title as string | undefined)?.slice(0, 200), category: (sp.category as string | undefined) ?? null } : undefined} />
          </>
        }
      />

      <div className="mb-4 flex gap-1 overflow-x-auto">
        {VIEWS.map((v) => (
          <Link key={v.key} href={`/tasks${qs(sp, { view: v.key || null, page: null, new: null })}`} className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium", (sp.view ?? "") === v.key ? "bg-white text-brand-700 shadow-card ring-1 ring-line" : "text-slate-500 hover:text-ink")}>
            {v.label}
          </Link>
        ))}
      </div>

      <Card>
        <FilterBar searchPlaceholder="Search tasks…" keep={["view"]}>
          <FilterSelect name="companyId" value={companyId ?? "all"} placeholder="All companies" placeholderValue="all" options={companies.map((c) => ({ value: c.id, label: c.name }))} />
          <FilterSelect name="projectId" value={sp.projectId} placeholder="All projects" options={projects.map((p) => ({ value: p.id, label: p.name }))} />
          <FilterSelect name="status" value={sp.status} placeholder="Any status" options={[{ value: "NOT_STARTED,IN_PROGRESS,REVISION_REQUIRED", label: "Pending (open)" }, ...TASK_STATUSES.map((s) => ({ value: s, label: humanize(s) }))]} />
          <FilterSelect name="priority" value={sp.priority} placeholder="Any priority" options={PRIORITIES.map((s) => ({ value: s, label: humanize(s) }))} />
          <FilterSelect name="category" value={sp.category} placeholder="Any category" options={TASK_CATEGORIES.map((s) => ({ value: s, label: s }))} />
          {members.length > 0 && <FilterSelect name="assigneeId" value={sp.assigneeId} placeholder="Anyone" options={[{ value: "none", label: "Unassigned" }, ...members.map((m) => ({ value: m.id, label: m.fullName }))]} />}
          <FilterSelect name="sort" value={sp.sort} placeholder="Sort: deadline" options={[{ value: "priority", label: "Sort: priority" }, { value: "updated", label: "Sort: recently updated" }, { value: "created", label: "Sort: newest" }, { value: "title", label: "Sort: title" }]} />
        </FilterBar>
        {items.length === 0 ? (
          <EmptyState
            icon={<ListTodo className="size-5" />}
            title={page > 1 && total > 0 ? "This page is empty" : "No tasks match"}
            description={page > 1 && total > 0 ? undefined : "Try clearing filters, or create a new task."}
            action={page > 1 && total > 0 ? <Link className={buttonClass("secondary")} href={`/tasks${qs(sp, { page: null })}`}>Back to first page</Link> : undefined}
          />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Task</Th>
                  <Th>Assignee</Th>
                  <Th>Status</Th>
                  <Th>Priority</Th>
                  <Th>Progress</Th>
                  <Th>Deadline</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((t) => {
                  const late = isOverdue(t.dueDate, t.status);
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <Td className="max-w-[380px]">
                        <Link href={`/tasks/${t.id}`} className="block truncate font-medium text-ink hover:text-brand-600">
                          {t.title}
                        </Link>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                          <span className="truncate">
                            {t.company.name}
                            {t.project && ` · ${t.project.name}`}
                            {t.category && ` · ${t.category}`}
                          </span>
                          {t._count.comments > 0 && (
                            <span className="flex items-center gap-0.5">
                              <MessageSquare className="size-3" />
                              {t._count.comments}
                            </span>
                          )}
                          {t._count.attachments > 0 && (
                            <span className="flex items-center gap-0.5">
                              <Paperclip className="size-3" />
                              {t._count.attachments}
                            </span>
                          )}
                        </div>
                      </Td>
                      <Td>
                        {t.assignee ? (
                          <span className="flex items-center gap-2">
                            <Avatar name={t.assignee.fullName} src={t.assignee.avatarUrl} size={24} />
                            <span className="truncate text-sm">{t.assignee.fullName}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted">Unassigned</span>
                        )}
                      </Td>
                      <Td>
                        <StatusBadge status={t.status} />
                      </Td>
                      <Td>
                        <PriorityBadge priority={t.priority} />
                      </Td>
                      <Td className="w-32">
                        <Progress value={t.progress} />
                        <span className="text-[11px] text-muted">{t.progress}%</span>
                      </Td>
                      <Td>
                        <span className={cn("flex items-center gap-1 whitespace-nowrap text-xs", late ? "font-medium text-rose-600" : "text-slate-600")}>
                          <CalendarClock className="size-3.5" />
                          {fmtDate(t.dueDate)}
                          {late && " · overdue"}
                        </span>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/tasks${qs(sp, { page: p })}`} />
          </>
        )}
      </Card>
    </>
  );
}
