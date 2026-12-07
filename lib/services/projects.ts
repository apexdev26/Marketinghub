import "server-only";
import type { z } from "zod";
import type { Prisma, ProjectStatus } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertManages, assertProject, getScope, projectWhere } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { PROJECT_STATUSES, type projectSchema } from "@/lib/validation";
import { audit, diff } from "./audit";
import { notify } from "./notifications";

type ProjectInput = z.infer<typeof projectSchema>;

export async function listProjects(
  user: SessionUser,
  opts: { q?: string; companyId?: string; status?: string; skip?: number; take?: number } = {},
) {
  const scope = await getScope(user);
  // AND-compose so a caller-supplied companyId can never widen the scope filter.
  const where: Prisma.ProjectWhereInput = {
    AND: [
      projectWhere(scope),
      ...(opts.companyId ? [{ companyId: opts.companyId }] : []),
      ...(opts.status && (PROJECT_STATUSES as readonly string[]).includes(opts.status) ? [{ status: opts.status as ProjectStatus }] : []),
      ...(opts.q ? [{ name: { contains: opts.q.replace(/\u0000/g, ""), mode: "insensitive" as const } }] : []),
    ],
  };
  const [items, total] = await Promise.all([
    db.project.findMany({
      where,
      orderBy: [{ status: "asc" }, { deadline: "asc" }],
      skip: opts.skip,
      take: opts.take,
      include: {
        company: { select: { id: true, name: true } },
        website: { select: { id: true, url: true } },
        assignments: { include: { user: { select: { id: true, fullName: true, avatarUrl: true } } } },
        _count: { select: { tasks: true } },
      },
    }),
    db.project.count({ where }),
  ]);
  // Progress = completed tasks / total tasks
  const done = await db.task.groupBy({
    by: ["projectId"],
    where: { projectId: { in: items.map((p) => p.id) }, status: "COMPLETED" },
    _count: true,
  });
  const doneMap = new Map(done.map((d) => [d.projectId, d._count]));
  return {
    items: items.map((p) => ({ ...p, completedTasks: doneMap.get(p.id) ?? 0 })),
    total,
  };
}

export async function getProject(user: SessionUser, id: string) {
  const p = await db.project.findFirst({
    where: { id, archivedAt: null },
    include: {
      company: { select: { id: true, name: true, managerId: true } },
      website: true,
      assignments: { include: { user: { select: { id: true, fullName: true, email: true, avatarUrl: true, designation: true } } } },
    },
  });
  if (!p) throw notFound("Project");
  assertProject(await getScope(user), p);
  return p;
}

async function validateAssignees(companyId: string, ids: string[]) {
  if (!ids.length) return;
  const members = await db.companyMember.count({ where: { companyId, userId: { in: ids } } });
  if (members !== new Set(ids).size) throw badRequest("All assigned employees must be members of the company");
}

async function validateWebsite(companyId: string, websiteId?: string | null) {
  if (!websiteId) return;
  const w = await db.website.findFirst({ where: { id: websiteId, companyId } });
  if (!w) throw badRequest("Website does not belong to this company");
}

export async function createProject(user: SessionUser, input: ProjectInput) {
  const { assigneeIds = [], ...data } = input;
  assertManages(await getScope(user), data.companyId);
  await validateWebsite(data.companyId, data.websiteId);
  await validateAssignees(data.companyId, assigneeIds);
  const p = await db.project.create({
    data: { ...data, assignments: { create: assigneeIds.map((userId) => ({ userId })) } },
  });
  await notify(assigneeIds, { type: "SYSTEM", title: `You were added to project "${p.name}"`, link: `/projects/${p.id}`, companyId: p.companyId }, user.id);
  await audit({ userId: user.id, action: "project.create", entityType: "Project", entityId: p.id, companyId: p.companyId, projectId: p.id, summary: `Created project ${p.name}`, after: input });
  return p;
}

export async function updateProject(user: SessionUser, id: string, input: Partial<ProjectInput>) {
  const before = await db.project.findUnique({ where: { id }, include: { assignments: true } });
  if (!before || before.archivedAt) throw notFound("Project");
  assertManages(await getScope(user), before.companyId);
  const { assigneeIds, companyId: _ignored, ...data } = input;
  await validateWebsite(before.companyId, data.websiteId);
  if (assigneeIds) await validateAssignees(before.companyId, assigneeIds); // validate everything before writing anything
  const updated = await db.project.update({ where: { id }, data });
  const d = diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
  if (assigneeIds) {
    const prev = before.assignments.map((a) => a.userId);
    const added = assigneeIds.filter((u) => !prev.includes(u));
    await db.$transaction([
      db.projectAssignment.deleteMany({ where: { projectId: id, userId: { notIn: assigneeIds } } }),
      db.projectAssignment.createMany({ data: added.map((userId) => ({ projectId: id, userId })), skipDuplicates: true }),
    ]);
    await notify(added, { type: "SYSTEM", title: `You were added to project "${updated.name}"`, link: `/projects/${id}`, companyId: before.companyId }, user.id);
    if (added.length || prev.length !== assigneeIds.length) {
      d.before.assignees = prev;
      d.after.assignees = assigneeIds;
      d.changed = true;
    }
  }
  if (d.changed) await audit({ userId: user.id, action: "project.update", entityType: "Project", entityId: id, companyId: before.companyId, projectId: id, summary: `Updated project ${updated.name}`, before: d.before, after: d.after });
  return updated;
}

export async function archiveProject(user: SessionUser, id: string) {
  const p = await db.project.findUnique({ where: { id } });
  if (!p) throw notFound("Project");
  assertManages(await getScope(user), p.companyId);
  await db.project.update({ where: { id }, data: { archivedAt: new Date() } });
  await audit({ userId: user.id, action: "project.archive", entityType: "Project", entityId: id, companyId: p.companyId, projectId: id, summary: `Archived project ${p.name}` });
}
