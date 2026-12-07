import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { changePasswordSchema, profileSchema } from "@/lib/validation";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/services/audit";

export const GET = withApi(async () => {
  const me = await requireUser();
  return db.user.findUniqueOrThrow({
    where: { id: me.id },
    select: { id: true, email: true, fullName: true, role: true, avatarUrl: true, phone: true, designation: true, department: true },
  });
});

export const PATCH = withApi(async (req) => {
  const me = await requireUser();
  const data = await parseBody(req, profileSchema);
  await db.user.update({ where: { id: me.id }, data });
  await audit({ userId: me.id, action: "user.profile_update", entityType: "User", entityId: me.id, after: data });
  return { ok: true };
});

/** Change password */
export const PUT = withApi(async (req) => {
  const me = await requireUser();
  const { currentPassword, newPassword } = await parseBody(req, changePasswordSchema);
  const user = await db.user.findUniqueOrThrow({ where: { id: me.id } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw badRequest("Current password is incorrect");
  await db.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(newPassword) } });
  await db.session.deleteMany({ where: { userId: me.id, NOT: { id: me.sessionId } } });
  await audit({ userId: me.id, action: "auth.password_change", entityType: "User", entityId: me.id, summary: "Changed password" });
  return { ok: true };
});
