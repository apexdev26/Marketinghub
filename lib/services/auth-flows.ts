import "server-only";
import type { TokenType } from "@prisma/client";
import { db } from "@/lib/db";
import { randomToken, sha256 } from "@/lib/crypto";
import { appUrl, sendMail } from "@/lib/mail";

const TTL: Record<TokenType, number> = { EMAIL_VERIFY: 48 * 3600e3, PASSWORD_RESET: 3600e3, TWO_FACTOR_LOGIN: 5 * 60e3 };

export async function issueToken(userId: string, type: TokenType) {
  await db.verificationToken.deleteMany({ where: { userId, type, usedAt: null } });
  const token = randomToken();
  await db.verificationToken.create({
    data: { userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TTL[type]) },
  });
  return token;
}

export async function consumeToken(token: string, type: TokenType) {
  const tokenHash = sha256(token);
  // Atomic single use: only one concurrent request can flip usedAt from null.
  const { count } = await db.verificationToken.updateMany({
    where: { tokenHash, type, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (count !== 1) return null;
  const row = await db.verificationToken.findUnique({ where: { tokenHash }, select: { userId: true } });
  return row?.userId ?? null;
}

export async function sendVerificationEmail(user: { id: string; email: string; fullName: string }) {
  const token = await issueToken(user.id, "EMAIL_VERIFY");
  const link = appUrl(`/verify-email?token=${token}`);
  await sendMail(
    user.email,
    "Verify your MarketingHub email",
    `<p>Hi ${user.fullName},</p><p>Please verify your email address: <a href="${link}">${link}</a></p><p>This link expires in 48 hours.</p>`,
  );
}

export async function sendPasswordResetEmail(user: { id: string; email: string; fullName: string }) {
  const token = await issueToken(user.id, "PASSWORD_RESET");
  const link = appUrl(`/reset-password?token=${token}`);
  await sendMail(
    user.email,
    "Reset your MarketingHub password",
    `<p>Hi ${user.fullName},</p><p>Reset your password: <a href="${link}">${link}</a></p><p>This link expires in 1 hour. If you didn't request it, ignore this email.</p>`,
  );
}
