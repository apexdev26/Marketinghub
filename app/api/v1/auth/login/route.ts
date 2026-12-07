import { withApi, parseBody, clientIp, reserveAttempt } from "@/lib/api";
import { loginSchema } from "@/lib/validation";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { ApiError } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { issueLoginTicket } from "@/lib/auth/two-factor";

// bcrypt hash of a random string: verifying against it makes unknown-email logins take as long as real ones.
const DUMMY_HASH = "$2b$12$zRv./CwwRviuO/d6.pqe/OoSB0Dn2ZkmYwPSYi9FCo49BHKJ70a9W";
const WINDOW = 15 * 60_000;

export const POST = withApi(async (req) => {
  const { email, password } = await parseBody(req, loginSchema);
  // Attempts are limited per account (can't be bypassed by changing IP) and, behind a trusted proxy, per IP.
  // Each attempt is reserved atomically before the password check (parallel guesses can't slip through) and
  // given back when the password was right, so only failures count.
  const ip = clientIp(req);
  const releaseAcct = await reserveAttempt(`login:acct:${email}`, 10, WINDOW);
  let releaseIp: () => Promise<void> = async () => {};
  if (ip) {
    try {
      releaseIp = await reserveAttempt(`login:ip:${ip}`, 50, WINDOW);
    } catch (e) {
      await releaseAcct();
      throw e;
    }
  }
  const user = await db.user.findUnique({ where: { email } });
  const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  // Same error for unknown email and wrong password (no account enumeration).
  if (!user || !valid) throw new ApiError(401, "Invalid email or password");
  await Promise.all([releaseAcct(), releaseIp()]);
  if (!user.isActive) throw new ApiError(403, "Your account is inactive. Contact an administrator.");
  if (process.env.REQUIRE_EMAIL_VERIFICATION === "true" && !user.emailVerifiedAt) {
    throw new ApiError(403, "Please verify your email address first. Check your inbox for the link.");
  }
  // Two-factor: no session yet — the client must send a code with this short-lived ticket to /auth/login/2fa.
  if (user.twoFactorEnabled) return { twoFactor: true, ticket: await issueLoginTicket(user.id) };
  await createSession(user.id);
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit({ userId: user.id, action: "auth.login", entityType: "User", entityId: user.id, summary: "Signed in" });
  return { ok: true };
});
