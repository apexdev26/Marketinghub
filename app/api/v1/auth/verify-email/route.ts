import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { consumeToken, sendVerificationEmail } from "@/lib/services/auth-flows";
import { badRequest } from "@/lib/errors";
import { requireUser } from "@/lib/auth/session";

export const POST = withApi(async (req) => {
  const { token } = await parseBody(req, z.object({ token: z.string().min(10) }));
  const userId = await consumeToken(token, "EMAIL_VERIFY");
  if (!userId) throw badRequest("This verification link is invalid or has expired.");
  await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  return { ok: true };
});

/** Resend verification for the signed-in user. */
export const PUT = withApi(async () => {
  const me = await requireUser();
  const user = await db.user.findUniqueOrThrow({ where: { id: me.id } });
  if (!user.emailVerifiedAt) await sendVerificationEmail(user);
  return { ok: true };
});
