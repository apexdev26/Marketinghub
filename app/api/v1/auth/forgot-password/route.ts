import { withApi, parseBody, rateLimit, clientIp } from "@/lib/api";
import { forgotSchema } from "@/lib/validation";
import { db } from "@/lib/db";
import { sendPasswordResetEmail } from "@/lib/services/auth-flows";

export const POST = withApi(async (req) => {
  const { email } = await parseBody(req, forgotSchema);
  await rateLimit(`forgot:acct:${email}`, 3, 15 * 60_000);
  const ip = clientIp(req);
  if (ip) await rateLimit(`forgot:ip:${ip}`, 20, 15 * 60_000);
  const user = await db.user.findUnique({ where: { email } });
  if (user?.isActive) await sendPasswordResetEmail(user);
  // Always the same response, whether or not the account exists.
  return { ok: true, message: "If an account exists for that email, a reset link has been sent." };
});
