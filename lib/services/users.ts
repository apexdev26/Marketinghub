import "server-only";
import type { z } from "zod";
import type { Prisma, TaskStatus, UserRole } from "@prisma/client";
import { todayKey } from "@/lib/utils";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getScope, projectWhere } from "@/lib/auth/scope";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { hashPassword } from "@/lib/auth/password";
import { randomToken } from "@/lib/crypto";
import { ROLES, type userSchema } from "@/lib/validation";
import { audit, diff } from "./audit";
import { sendInvitationEmail } from "./auth-flows";

export const publicUserSelect = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  avatarUrl: true,
  phone: true,
  designation: true,
  department: true,
  joiningDate: true,
  isActive: true,
  emailVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
  reportingManager: { select: { id: true, fullName: true } },
} satisfies Prisma.UserSelect;

/** Users the caller may see: admins → all, managers → people in their companies, members → themselves + colleagues in their companies. */
async function visibleUserWhere(user: SessionUser): Promise<Prisma.UserWhereInput> {
  if (user.role === "SUPER_ADMIN") return {};
  const scope = await getScope(user);
  return { OR: [{ id: user.id }, { companyMemberships: { some: { companyId: { in: scope.companyIds } } } }] };
}

export async function listUsers(
  user: SessionUser,
  opts: { q?: string; role?: string; status?: string; companyId?: string; skip?: number; take?: number } = {},
) {
  const and: Prisma.UserWhereInput[] = [await visibleUserWhere(user)];
  if (opts.q) and.push({ OR: [{ fullName: { contains: opts.q.replace(/\u0000/g, ""), mode: "insensitive" } }, { email: { contains: opts.q.replace(/\u0000/g, ""), mode: "insensitive" } }, { designation: { contains: opts.q.replace(/\u0000/g, ""), mode: "insensitive" } }] });
  if (opts.role && (ROLES as readonly string[]).includes(opts.role)) and.push({ role: opts.role as UserRole });
  if (opts.status === "active" || opts.status === "inactive") and.push({ isActive: opts.status === "active" });
  if (opts.companyId) and.push({ companyMemberships: { some: { companyId: opts.companyId } } });
  const where = { AND: and };
  // Non-admins only see a colleague's memberships in companies they themselves can access.
  const scope = await getScope(user);
  const membershipWhere = scope.all ? {} : { companyId: { in: scope.companyIds } };
  const [items, total] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: { fullName: "asc" },
      skip: opts.skip,
      take: opts.take,
      select: { ...publicUserSelect, companyMemberships: { where: membershipWhere, select: { company: { select: { id: true, name: true } } } } },
    }),
    db.user.count({ where }),
  ]);
  return { items, total };
}

export async function getUserProfile(viewer: SessionUser, id: string) {
  const where = { AND: [{ id }, await visibleUserWhere(viewer)] };
  // Admins and the user themself see everything; others only see the parts inside their own scope.
  const scope = await getScope(viewer);
  const full = scope.all || viewer.id === id;
  const u = await db.user.findFirst({
    where,
    select: {
      ...publicUserSelect,
      reportingManagerId: true,
      companyMemberships: { where: full ? {} : { companyId: { in: scope.companyIds } }, select: { company: { select: { id: true, name: true } } } },
      projectAssignments: {
        where: { project: full ? { archivedAt: null } : projectWhere(scope) },
        select: { project: { select: { id: true, name: true, status: true, company: { select: { name: true } } } } },
      },
    },
  });
  if (!u) throw notFound("User");
  const stats = await userTaskStats(id, full ? undefined : scope.companyIds);
  return { ...u, stats };
}

/** Task statistics for an assignee, optionally limited to some companies (for scoped viewers). */
export async function userTaskStats(userId: string, companyIds?: string[]) {
  const now = new Date();
  const base: Prisma.TaskWhereInput = { assigneeId: userId, ...(companyIds ? { companyId: { in: companyIds } } : {}) };
  const OPEN = { in: ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED"] as TaskStatus[] };
  const [byStatus, overdue, completedWithDue, hours] = await Promise.all([
    db.task.groupBy({ by: ["status"], where: base, _count: true }),
    db.task.count({ where: { ...base, dueDate: { lt: todayKey(now) }, status: OPEN } }),
    db.task.findMany({ where: { ...base, status: "COMPLETED", dueDate: { not: null }, completedAt: { not: null } }, select: { dueDate: true, completedAt: true } }),
    db.task.aggregate({ where: { ...base, status: "COMPLETED" }, _sum: { estimatedHours: true, actualHours: true } }),
  ]);
  // Deadlines are day-precision: finishing any time on the due day counts as on time.
  const onTime = completedWithDue.filter((t) => todayKey(t.completedAt!) <= t.dueDate!).length;
  const completedTotal = completedWithDue.length;
  const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
  const completed = count("COMPLETED");
  return {
    completed,
    // "To do" = not started yet or sent back for revision (in progress / under review are shown separately).
    pending: count("NOT_STARTED") + count("REVISION_REQUIRED"),
    inProgress: count("IN_PROGRESS"),
    underReview: count("UNDER_REVIEW"),
    revision: count("REVISION_REQUIRED"),
    notStarted: count("NOT_STARTED"),
    overdue,
    onTimeRate: completedTotal ? Math.round((onTime / completedTotal) * 100) : null,
    estimatedHours: hours._sum.estimatedHours ?? 0,
    actualHours: hours._sum.actualHours ?? 0,
  };
}

type UserInput = z.infer<typeof userSchema>;

export async function createUser(actor: SessionUser, input: UserInput) {
  if (!can(actor.role, "user.manage")) throw forbidden();
  const { companyIds = [], password, ...data } = input;
  const invite = !password;
  const u = await db.user.create({
    data: {
      ...data,
      passwordHash: await hashPassword(password ?? randomToken()),
      emailVerifiedAt: invite ? null : new Date(),
      companyMemberships: { create: companyIds.map((companyId) => ({ companyId })) },
    },
  });
  // No password given → email an invitation (set-your-password link, valid 72 h).
  if (invite) await sendInvitationEmail(u, actor);
  await audit({ userId: actor.id, action: "user.create", entityType: "User", entityId: u.id, summary: `Created user ${u.fullName} (${u.role})`, after: { ...data, companyIds } });
  return u;
}

export async function updateUser(actor: SessionUser, id: string, input: Partial<UserInput>) {
  if (!can(actor.role, "user.manage")) throw forbidden();
  const before = await db.user.findUnique({ where: { id }, include: { companyMemberships: true } });
  if (!before) throw notFound("User");
  if (id === actor.id && (input.role && input.role !== before.role || input.isActive === false)) {
    throw forbidden("You cannot change your own role or deactivate yourself");
  }
  const { companyIds, password, ...data } = input;
  const updated = await db.user.update({
    where: { id },
    data: { ...data, ...(password ? { passwordHash: await hashPassword(password) } : {}) },
  });
  const d = diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
  if (companyIds) {
    const prev = before.companyMemberships.map((m) => m.companyId);
    await db.$transaction([
      db.companyMember.deleteMany({ where: { userId: id, companyId: { notIn: companyIds } } }),
      db.companyMember.createMany({ data: companyIds.map((companyId) => ({ companyId, userId: id })), skipDuplicates: true }),
      db.projectAssignment.deleteMany({ where: { userId: id, project: { companyId: { notIn: companyIds } } } }),
    ]);
    if (JSON.stringify([...prev].sort()) !== JSON.stringify([...companyIds].sort())) {
      d.before.companyIds = prev;
      d.after.companyIds = companyIds;
      d.changed = true;
    }
  }
  if (data.isActive === false || password) await db.session.deleteMany({ where: { userId: id } });
  if (password) d.after.password = "[changed]";
  if (d.changed) await audit({ userId: actor.id, action: "user.update", entityType: "User", entityId: id, summary: `Updated user ${updated.fullName}`, before: d.before, after: d.after });
  return updated;
}

/** Send the invitation again (a new 72-hour link) to someone who hasn't signed in yet. */
export async function resendInvitation(actor: SessionUser, id: string) {
  if (!can(actor.role, "user.manage")) throw forbidden();
  const u = await db.user.findUnique({ where: { id } });
  if (!u) throw notFound("User");
  if (u.lastLoginAt) throw badRequest("This person has already signed in — they can use “Forgot password” instead");
  if (!u.isActive) throw badRequest("Activate the user first");
  await sendInvitationEmail(u, actor);
  await audit({ userId: actor.id, action: "user.invite_resend", entityType: "User", entityId: u.id, summary: `Re-sent the invitation to ${u.fullName}` });
  return { ok: true };
}
