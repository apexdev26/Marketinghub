import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";

export type ActivityFilters = { q?: string; companyId?: string; userId?: string; entityType?: string; from?: Date; to?: Date; skip?: number; take?: number };

export async function listActivity(user: SessionUser, f: ActivityFilters) {
  const scope = await getScope(user);
  const and: Prisma.ActivityLogWhereInput[] = [];
  // Admin: everything. Manager: their companies + own actions. Member: own actions only.
  if (scope.role === "MANAGER") and.push({ OR: [{ companyId: { in: scope.companyIds } }, { userId: user.id }] });
  if (scope.role === "MEMBER") and.push({ userId: user.id });
  if (f.companyId) and.push({ companyId: f.companyId });
  if (f.userId) and.push({ userId: f.userId });
  if (f.entityType) and.push({ entityType: f.entityType });
  if (f.from) and.push({ createdAt: { gte: f.from } });
  if (f.to) and.push({ createdAt: { lte: f.to } });
  if (f.q) and.push({ OR: [{ summary: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }, { action: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }] });
  const where = { AND: and };
  const [items, total] = await Promise.all([
    db.activityLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: f.skip,
      take: f.take,
      include: { user: { select: { id: true, fullName: true } }, company: { select: { id: true, name: true } }, project: { select: { id: true, name: true } } },
    }),
    db.activityLog.count({ where }),
  ]);
  return { items, total };
}
