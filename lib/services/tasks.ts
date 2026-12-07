import "server-only";
import type { z } from "zod";
import type { Prisma, Priority, TaskStatus } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope, taskWhere, type Scope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { PRIORITIES, TASK_STATUSES, type taskSchema, type taskUpdateSchema } from "@/lib/validation";
import { todayKey } from "@/lib/utils";
import { audit } from "./audit";
import { companyReviewers, notify } from "./notifications";

export type TaskFilters = {
  q?: string;
  status?: string;
  priority?: string;
  companyId?: string;
  projectId?: string;
  assigneeId?: string;
  category?: string;
  view?: "mine" | "overdue" | "review" | "all";
  sort?: string;
  skip?: number;
  take?: number;
};

const OPEN: TaskStatus[] = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED"];

export function buildTaskWhere(scope: Scope, f: TaskFilters): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [taskWhere(scope)];
  if (f.companyId) and.push({ companyId: f.companyId });
  if (f.projectId) and.push({ projectId: f.projectId });
  if (f.assigneeId) and.push({ assigneeId: f.assigneeId === "none" ? null : f.assigneeId });
  // Unknown enum values in the URL are ignored rather than crashing the query.
  const statuses = f.status?.split(",").filter((s): s is TaskStatus => (TASK_STATUSES as readonly string[]).includes(s));
  if (statuses?.length) and.push({ status: { in: statuses } });
  if (f.priority && (PRIORITIES as readonly string[]).includes(f.priority)) and.push({ priority: f.priority as Priority });
  if (f.category) and.push({ category: f.category });
  if (f.q) and.push({ OR: [{ title: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }, { description: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }] });
  if (f.view === "mine") and.push({ assigneeId: scope.userId });
  if (f.view === "overdue") and.push({ dueDate: { lt: todayKey() }, status: { in: OPEN } });
  if (f.view === "review") and.push({ status: "UNDER_REVIEW" });
  return { AND: and };
}

const SORTS: Record<string, Prisma.TaskOrderByWithRelationInput[]> = {
  due: [{ dueDate: { sort: "asc", nulls: "last" } }],
  "-due": [{ dueDate: { sort: "desc", nulls: "last" } }],
  priority: [{ priority: "desc" }, { dueDate: { sort: "asc", nulls: "last" } }],
  created: [{ createdAt: "desc" }],
  updated: [{ updatedAt: "desc" }],
  title: [{ title: "asc" }],
};

export const taskListInclude = {
  company: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
  assignee: { select: { id: true, fullName: true, avatarUrl: true } },
  _count: { select: { comments: true, attachments: true } },
} satisfies Prisma.TaskInclude;

export async function listTasks(user: SessionUser, f: TaskFilters) {
  const scope = await getScope(user);
  const where = buildTaskWhere(scope, f);
  const [items, total] = await Promise.all([
    db.task.findMany({ where, orderBy: SORTS[f.sort ?? "due"] ?? SORTS.due, skip: f.skip, take: f.take, include: taskListInclude }),
    db.task.count({ where }),
  ]);
  return { items, total };
}

export async function countTasks(user: SessionUser, f: TaskFilters) {
  return db.task.count({ where: buildTaskWhere(await getScope(user), f) });
}

async function loadTask(user: SessionUser, id: string) {
  const scope = await getScope(user);
  const task = await db.task.findFirst({ where: { AND: [{ id }, taskWhere(scope)] } });
  if (!task) throw notFound("Task");
  return { task, scope };
}

export async function getTask(user: SessionUser, id: string) {
  await loadTask(user, id);
  return db.task.findUniqueOrThrow({
    where: { id },
    include: {
      company: { select: { id: true, name: true, managerId: true } },
      project: { select: { id: true, name: true } },
      assignee: { select: { id: true, fullName: true, avatarUrl: true, email: true } },
      reviewer: { select: { id: true, fullName: true } },
      createdBy: { select: { id: true, fullName: true } },
      comments: { orderBy: { createdAt: "asc" }, include: { author: { select: { id: true, fullName: true, avatarUrl: true } } } },
      attachments: { orderBy: { createdAt: "desc" }, include: { uploadedBy: { select: { id: true, fullName: true } } } },
      activities: { orderBy: { createdAt: "desc" }, take: 100, include: { user: { select: { id: true, fullName: true } } } },
    },
  });
}

async function validateRefs(companyId: string, projectId?: string | null, assigneeId?: string | null, reviewerId?: string | null) {
  if (reviewerId) {
    // Reviewer must be able to approve work in this company: a super admin, or a manager of/in the company.
    const r = await db.user.findUnique({ where: { id: reviewerId }, select: { isActive: true, role: true, managedCompanies: { where: { id: companyId }, select: { id: true } }, companyMemberships: { where: { companyId }, select: { companyId: true } } } });
    const ok = r?.isActive && (r.role === "SUPER_ADMIN" || (r.role === "MANAGER" && (r.managedCompanies.length > 0 || r.companyMemberships.length > 0)));
    if (!ok) throw badRequest("Reviewer must be an active manager of this company or a super admin");
  }
  if (projectId) {
    const p = await db.project.findFirst({ where: { id: projectId, companyId, archivedAt: null } });
    if (!p) throw badRequest("Project does not belong to the selected company");
  }
  if (assigneeId) {
    const m = await db.companyMember.findUnique({ where: { companyId_userId: { companyId, userId: assigneeId } } });
    const u = await db.user.findUnique({ where: { id: assigneeId }, select: { isActive: true, role: true } });
    if (!u?.isActive) throw badRequest("Assignee is not an active user");
    if (!m && u.role !== "SUPER_ADMIN") throw badRequest("Assignee must be a member of the company");
  }
}

export async function createTask(user: SessionUser, input: z.infer<typeof taskSchema>) {
  const scope = await getScope(user);
  assertCompany(scope, input.companyId);
  if (user.role === "MEMBER") {
    // Members may create tasks for themselves inside their assigned projects only.
    if (!input.projectId || !scope.projectIds?.includes(input.projectId)) throw forbidden("Team members can only create tasks in their assigned projects");
    if (input.assigneeId && input.assigneeId !== user.id) throw forbidden("Team members can only assign tasks to themselves");
    input.assigneeId = user.id;
    input.reviewerId = null; // reviewer is chosen by managers; defaults to the company manager
  }
  await validateRefs(input.companyId, input.projectId, input.assigneeId, input.reviewerId);
  if (input.dueDate && input.startDate && input.dueDate < input.startDate) throw badRequest("Deadline must be after the start date");

  const task = await db.task.create({
    data: { ...input, createdById: user.id, activities: { create: { userId: user.id, action: "created" } } },
  });
  // Make sure the assignee can see the project the task lives in.
  if (task.projectId && task.assigneeId) {
    await db.projectAssignment.upsert({
      where: { projectId_userId: { projectId: task.projectId, userId: task.assigneeId } },
      create: { projectId: task.projectId, userId: task.assigneeId },
      update: {},
    });
  }
  await notify([task.assigneeId], { type: "TASK_ASSIGNED", title: `New task: ${task.title}`, body: `Assigned by ${user.fullName}`, link: `/tasks/${task.id}`, companyId: task.companyId }, user.id);
  await audit({ userId: user.id, action: "task.create", entityType: "Task", entityId: task.id, companyId: task.companyId, projectId: task.projectId, summary: `Created task "${task.title}"`, after: input });
  return task;
}

const MEMBER_EDITABLE = new Set(["status", "progress", "actualHours", "description"]);
const MEMBER_STATUSES: TaskStatus[] = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW"];

export async function updateTask(user: SessionUser, id: string, input: z.infer<typeof taskUpdateSchema>) {
  const { task } = await loadTask(user, id);
  const isManager = can(user.role, "task.assign");

  if (!isManager) {
    if (task.assigneeId !== user.id && task.createdById !== user.id) throw forbidden("You can only update your own tasks");
    const illegal = Object.keys(input).filter((k) => !MEMBER_EDITABLE.has(k) && (input as Record<string, unknown>)[k] !== undefined);
    if (illegal.length) throw forbidden(`Team members cannot change: ${illegal.join(", ")}`);
    if (input.status && !MEMBER_STATUSES.includes(input.status)) throw forbidden("Submit the task for review; a manager will approve it");
    if (task.status === "COMPLETED") throw forbidden("Completed tasks can only be reopened by a manager");
  }
  if (input.companyId && input.companyId !== task.companyId) throw badRequest("Tasks cannot be moved between companies");
  delete input.companyId;
  // Date inputs are day-precision: ignore "changes" that keep the same calendar day.
  for (const k of ["startDate", "dueDate"] as const) {
    const v = input[k];
    const prev = task[k];
    if (v && prev && v.toISOString().slice(0, 10) === prev.toISOString().slice(0, 10)) delete input[k];
  }
  // Only validate references that actually change (an existing archived project / admin reviewer stays valid).
  const changed = <K extends "projectId" | "assigneeId" | "reviewerId">(k: K) => (input[k] !== undefined && input[k] !== task[k] ? input[k] : undefined);
  await validateRefs(task.companyId, changed("projectId"), changed("assigneeId"), changed("reviewerId"));
  const start = input.startDate !== undefined ? input.startDate : task.startDate;
  const due = input.dueDate !== undefined ? input.dueDate : task.dueDate;
  if (start && due && due < start) throw badRequest("Deadline must be after the start date");

  const data: Prisma.TaskUncheckedUpdateInput = { ...input };
  if (input.status && input.status !== task.status) {
    if (input.status === "UNDER_REVIEW") data.submittedAt = new Date();
    if (input.status === "COMPLETED") {
      data.completedAt = new Date();
      data.progress = 100;
    } else data.completedAt = null;
    // Reopening completed work: it is no longer 100% done.
    if (task.status === "COMPLETED" && input.status !== "COMPLETED" && input.progress === undefined) data.progress = Math.min(task.progress, 90);
    if (input.status === "IN_PROGRESS" && !task.startDate) data.startDate = new Date();
  }

  // Activity history for every changed field.
  const activities: Prisma.TaskActivityCreateManyInput[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    const prev = (task as Record<string, unknown>)[k];
    const fmt = (x: unknown) => (x == null ? null : x instanceof Date ? x.toISOString() : String(x));
    if (fmt(prev) !== fmt(v)) activities.push({ taskId: id, userId: user.id, action: `changed ${k}`, fromValue: fmt(prev), toValue: fmt(v) });
  }
  if (!activities.length) return task;

  // Human-readable history for reference fields.
  const ids = activities.filter((a) => /Id$/.test(a.action)).flatMap((a) => [a.fromValue, a.toValue]).filter((x): x is string => !!x);
  if (ids.length) {
    const [users, projects] = await Promise.all([
      db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }),
      db.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    ]);
    const names = new Map<string, string>([...users.map((u) => [u.id, u.fullName] as const), ...projects.map((p) => [p.id, p.name] as const)]);
    for (const a of activities) {
      if (!/Id$/.test(a.action)) continue;
      a.action = a.action.replace(/Id$/, "").replace("changed assignee", "reassigned").replace("changed reviewer", "changed reviewer");
      a.fromValue = a.fromValue ? names.get(a.fromValue) ?? a.fromValue : "nobody";
      a.toValue = a.toValue ? names.get(a.toValue) ?? a.toValue : "nobody";
    }
  }

  const updated = await db.$transaction(async (tx) => {
    const t = await tx.task.update({ where: { id }, data });
    await tx.taskActivity.createMany({ data: activities });
    return t;
  });

  if (updated.projectId && updated.assigneeId) {
    await db.projectAssignment.upsert({
      where: { projectId_userId: { projectId: updated.projectId, userId: updated.assigneeId } },
      create: { projectId: updated.projectId, userId: updated.assigneeId },
      update: {},
    });
  }

  // Notifications
  if (input.assigneeId && input.assigneeId !== task.assigneeId) {
    await notify([input.assigneeId], { type: "TASK_ASSIGNED", title: `Task assigned to you: ${updated.title}`, body: `By ${user.fullName}`, link: `/tasks/${id}`, companyId: task.companyId }, user.id);
  }
  if (input.status === "UNDER_REVIEW" && task.status !== "UNDER_REVIEW") {
    const reviewers = updated.reviewerId ? [updated.reviewerId] : await companyReviewers(task.companyId);
    await notify(reviewers, { type: "TASK_SUBMITTED", title: `Approval requested: ${updated.title}`, body: `Submitted by ${user.fullName}`, link: `/tasks/${id}`, companyId: task.companyId }, user.id);
  }
  if (input.status === "COMPLETED" && task.status !== "COMPLETED") {
    await notify([updated.assigneeId, updated.createdById], { type: "TASK_COMPLETED", title: `Task completed: ${updated.title}`, link: `/tasks/${id}`, companyId: task.companyId }, user.id);
  }

  await audit({
    userId: user.id,
    action: "task.update",
    entityType: "Task",
    entityId: id,
    companyId: task.companyId,
    projectId: updated.projectId,
    summary: `Updated task "${updated.title}"`,
    before: Object.fromEntries(activities.map((a) => [a.action.replace("changed ", ""), a.fromValue])),
    after: Object.fromEntries(activities.map((a) => [a.action.replace("changed ", ""), a.toValue])),
  });
  return updated;
}

export async function reviewTask(user: SessionUser, id: string, decision: "APPROVE" | "REJECT", note?: string | null) {
  if (!can(user.role, "task.approve")) throw forbidden();
  const { task } = await loadTask(user, id);
  if (task.status !== "UNDER_REVIEW") throw badRequest("Only tasks under review can be approved or rejected");
  const status: TaskStatus = decision === "APPROVE" ? "COMPLETED" : "REVISION_REQUIRED";
  await db.$transaction([
    db.task.update({
      where: { id },
      data: {
        status,
        reviewNote: note ?? null,
        reviewerId: user.id,
        completedAt: status === "COMPLETED" ? new Date() : null,
        progress: status === "COMPLETED" ? 100 : task.progress,
      },
    }),
    db.taskActivity.create({ data: { taskId: id, userId: user.id, action: decision === "APPROVE" ? "approved" : "requested revision", fromValue: task.status, toValue: status } }),
    ...(note ? [db.taskComment.create({ data: { taskId: id, authorId: user.id, body: `${decision === "APPROVE" ? "✅ Approved" : "↩️ Revision requested"}: ${note}`, isWorkNote: true } })] : []),
  ]);
  await notify([task.assigneeId], {
    type: decision === "APPROVE" ? "TASK_APPROVED" : "TASK_REJECTED",
    title: decision === "APPROVE" ? `Approved: ${task.title}` : `Revision required: ${task.title}`,
    body: note ?? undefined,
    link: `/tasks/${id}`,
    companyId: task.companyId,
  }, user.id);
  await audit({ userId: user.id, action: decision === "APPROVE" ? "task.approve" : "task.reject", entityType: "Task", entityId: id, companyId: task.companyId, projectId: task.projectId, summary: `${decision === "APPROVE" ? "Approved" : "Rejected"} "${task.title}"`, before: { status: task.status }, after: { status, note } });
}

export async function deleteTask(user: SessionUser, id: string) {
  if (!can(user.role, "task.delete")) throw forbidden();
  const { task } = await loadTask(user, id);
  await db.task.delete({ where: { id } });
  await audit({ userId: user.id, action: "task.delete", entityType: "Task", entityId: id, companyId: task.companyId, projectId: task.projectId, summary: `Deleted task "${task.title}"`, before: task });
}

export async function addComment(user: SessionUser, taskId: string, body: string, isWorkNote = false) {
  const { task } = await loadTask(user, taskId);
  const c = await db.taskComment.create({ data: { taskId, authorId: user.id, body, isWorkNote } });
  await notify([task.assigneeId, task.createdById, task.reviewerId], { type: "TASK_COMMENT", title: `${user.fullName} commented on "${task.title}"`, body: body.slice(0, 140), link: `/tasks/${taskId}`, companyId: task.companyId }, user.id);
  return c;
}

export async function assertTaskAccess(user: SessionUser, taskId: string) {
  return (await loadTask(user, taskId)).task;
}
