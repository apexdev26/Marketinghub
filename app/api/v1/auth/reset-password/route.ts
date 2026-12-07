import { withApi, parseBody } from "@/lib/api";
import { resetSchema } from "@/lib/validation";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { consumeToken } from "@/lib/services/auth-flows";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/services/audit";

export const POST = withApi(async (req) => {
  const { token, password } = await parseBody(req, resetSchema);
  const userId = await consumeToken(token, "PASSWORD_RESET");
  if (!userId) throw badRequest("This reset link is invalid or has expired. Request a new one.");
  await db.user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(password), emailVerifiedAt: new Date() },
  });
  await db.session.deleteMany({ where: { userId } }); // sign out everywhere
  await audit({ userId, action: "auth.password_reset", entityType: "User", entityId: userId, summary: "Reset password" });
  return { ok: true };
});
