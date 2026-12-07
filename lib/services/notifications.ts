import "server-only";
import type { NotificationType } from "@prisma/client";
import { db } from "@/lib/db";

export async function notify(
  userIds: (string | null | undefined)[],
  n: { type: NotificationType; title: string; body?: string; link?: string; companyId?: string | null },
  exceptUserId?: string,
) {
  const ids = [...new Set(userIds.filter((u): u is string => !!u && u !== exceptUserId))];
  if (!ids.length) return;
  await db.notification.createMany({ data: ids.map((userId) => ({ userId, ...n })) });
}

/** Reviewers for a company: its manager plus active super admins. */
export async function companyReviewers(companyId: string) {
  const [company, admins] = await Promise.all([
    db.company.findUnique({ where: { id: companyId }, select: { managerId: true } }),
    db.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select: { id: true } }),
  ]);
  return [company?.managerId, ...admins.map((a) => a.id)];
}
