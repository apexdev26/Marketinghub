import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { createSession } from "@/lib/auth/session";
import { completeLogin } from "@/lib/auth/two-factor";
import { ApiError } from "@/lib/errors";
import { audit } from "@/lib/services/audit";

/** POST /auth/login/2fa {ticket, code} — second sign-in step: authenticator code or a recovery code. */
export const POST = withApi(async (req) => {
  const { ticket, code } = await parseBody(req, z.object({ ticket: z.string().min(20).max(100), code: z.string().trim().min(6).max(20) }));
  const { userId, how } = await completeLogin(ticket, code);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.isActive) throw new ApiError(403, "Your account is inactive. Contact an administrator.");
  await createSession(userId);
  await db.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  await audit({ userId, action: "auth.login", entityType: "User", entityId: userId, summary: `Signed in (two-factor${how === "recovery" ? ", recovery code" : ""})` });
  return { ok: true, recoveryCodesLeft: how === "recovery" ? user.twoFactorRecovery.length : undefined };
});
