import "server-only";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { forbidden, notFound } from "@/lib/errors";
import type { SessionUser } from "./session";

/**
 * Data-isolation scope for a user.
 *  - SUPER_ADMIN: everything
 *  - MANAGER: companies they manage or are a member of (all projects inside)
 *  - MEMBER: companies they are a member of, and only projects assigned to them
 */
export type Scope = {
  all: boolean;
  companyIds: string[];
  /** null = every project inside companyIds */
  projectIds: string[] | null;
  userId: string;
  role: SessionUser["role"];
};

export const getScope = cache(async (user: SessionUser): Promise<Scope> => {
  if (user.role === "SUPER_ADMIN") return { all: true, companyIds: [], projectIds: null, userId: user.id, role: user.role };
  const memberships = await db.companyMember.findMany({
    where: { userId: user.id, company: { archivedAt: null } },
    select: { companyId: true },
  });
  const companyIds = new Set(memberships.map((m) => m.companyId));
  if (user.role === "MANAGER") {
    const managed = await db.company.findMany({ where: { managerId: user.id, archivedAt: null }, select: { id: true } });
    managed.forEach((c) => companyIds.add(c.id));
    return { all: false, companyIds: [...companyIds], projectIds: null, userId: user.id, role: user.role };
  }
  const assignments = await db.projectAssignment.findMany({
    where: { userId: user.id, project: { companyId: { in: [...companyIds] } } },
    select: { projectId: true },
  });
  return {
    all: false,
    companyIds: [...companyIds],
    projectIds: assignments.map((a) => a.projectId),
    userId: user.id,
    role: user.role,
  };
});

export function companyWhere(scope: Scope): Prisma.CompanyWhereInput {
  return scope.all ? { archivedAt: null } : { id: { in: scope.companyIds }, archivedAt: null };
}

export function projectWhere(scope: Scope): Prisma.ProjectWhereInput {
  if (scope.all) return { archivedAt: null };
  return {
    archivedAt: null,
    companyId: { in: scope.companyIds },
    ...(scope.projectIds ? { id: { in: scope.projectIds } } : {}),
  };
}

export function taskWhere(scope: Scope): Prisma.TaskWhereInput {
  if (scope.all) return {};
  if (scope.projectIds) {
    // Members: tasks in their assigned projects, or assigned directly to them, within their companies.
    return {
      companyId: { in: scope.companyIds },
      OR: [{ projectId: { in: scope.projectIds } }, { assigneeId: scope.userId }, { createdById: scope.userId }],
    };
  }
  return { companyId: { in: scope.companyIds } };
}

export function canAccessCompany(scope: Scope, companyId: string) {
  return scope.all || scope.companyIds.includes(companyId);
}

export function assertCompany(scope: Scope, companyId: string) {
  if (!canAccessCompany(scope, companyId)) throw notFound("Company");
}

export function assertProject(scope: Scope, project: { id: string; companyId: string }) {
  if (!canAccessCompany(scope, project.companyId)) throw notFound("Project");
  if (scope.projectIds && !scope.projectIds.includes(project.id)) throw notFound("Project");
}

/** Managers/admins manage a company; members never do. */
export function assertManages(scope: Scope, companyId: string) {
  if (scope.role === "MEMBER") throw forbidden();
  assertCompany(scope, companyId);
}
