import { withApi, parseBody, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { taskSchema } from "@/lib/validation";
import { createTask, listTasks, type TaskFilters } from "@/lib/services/tasks";
import { exportRows } from "@/lib/export";

function filtersFrom(sp: URLSearchParams): TaskFilters {
  const g = (k: string) => sp.get(k) || undefined;
  return {
    q: g("q"),
    status: g("status"),
    priority: g("priority"),
    companyId: g("companyId"),
    projectId: g("projectId"),
    assigneeId: g("assigneeId"),
    category: g("category"),
    view: g("view") as TaskFilters["view"],
    sort: g("sort"),
  };
}

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const format = sp.get("format");
  if (format === "csv" || format === "xlsx") {
    const { items } = await listTasks(user, { ...filtersFrom(sp), take: 10000 });
    return exportRows(items, [
      { header: "Title", value: (t) => t.title },
      { header: "Company", value: (t) => t.company.name },
      { header: "Project", value: (t) => t.project?.name },
      { header: "Category", value: (t) => t.category },
      { header: "Assignee", value: (t) => t.assignee?.fullName },
      { header: "Status", value: (t) => t.status },
      { header: "Priority", value: (t) => t.priority },
      { header: "Progress %", value: (t) => t.progress },
      { header: "Start", value: (t) => t.startDate },
      { header: "Deadline", value: (t) => t.dueDate },
      { header: "Est. hours", value: (t) => t.estimatedHours },
      { header: "Actual hours", value: (t) => t.actualHours },
      { header: "Completed", value: (t) => t.completedAt },
    ], format, `tasks-${new Date().toISOString().slice(0, 10)}`);
  }
  const { page, pageSize, skip, take } = pageParams(sp);
  const r = await listTasks(user, { ...filtersFrom(sp), skip, take });
  return { ...r, page, pageSize };
});

export const POST = withApi(async (req) => {
  const user = await requireUser("task.create");
  return createTask(user, await parseBody(req, taskSchema));
});
