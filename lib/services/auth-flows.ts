import "server-only";
import type { TokenType } from "@prisma/client";
import { db } from "@/lib/db";
import { randomToken, sha256 } from "@/lib/crypto";
import { appUrl, sendMail } from "@/lib/mail";
import { getBranding } from "@/lib/branding";

const TTL: Record<TokenType, number> = { EMAIL_VERIFY: 48 * 3600e3, PASSWORD_RESET: 3600e3, TWO_FACTOR_LOGIN: 5 * 60e3 };

const INVITE_TTL = 72 * 3600e3;

export async function issueToken(userId: string, type: TokenType, ttlMs = TTL[type]) {
  await db.verificationToken.deleteMany({ where: { userId, type, usedAt: null } });
  const token = randomToken();
  await db.verificationToken.create({
    data: { userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMs) },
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

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const button = (href: string, label: string) => `<p style="margin:20px 0"><a href="${esc(href)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block;font-weight:600">${esc(label)}</a></p><p style="font-size:12px;color:#64748b">Or open this link: ${esc(href)}</p>`;

export async function sendVerificationEmail(user: { id: string; email: string; fullName: string }) {
  const { appName } = await getBranding();
  const token = await issueToken(user.id, "EMAIL_VERIFY");
  const link = appUrl(`/verify-email?token=${token}`);
  await sendMail(user.email, `Verify your ${appName} email`, `<p>Hi ${esc(user.fullName)},</p><p>Please confirm your email address for ${esc(appName)}.</p>${button(link, "Verify email")}<p>This link expires in 48 hours.</p>`);
}

export async function sendPasswordResetEmail(user: { id: string; email: string; fullName: string }) {
  const { appName } = await getBranding();
  const token = await issueToken(user.id, "PASSWORD_RESET");
  const link = appUrl(`/reset-password?token=${token}`);
  await sendMail(user.email, `Reset your ${appName} password`, `<p>Hi ${esc(user.fullName)},</p><p>We received a request to reset your password.</p>${button(link, "Reset password")}<p>This link expires in 1 hour. If you didn't request it, you can ignore this email.</p>`);
}

/** Invitation for a new team member: a "set your password" link valid for 72 hours. */
export async function sendInvitationEmail(user: { id: string; email: string; fullName: string; role?: string }, inviter?: { fullName: string } | null) {
  const b = await getBranding();
  const token = await issueToken(user.id, "PASSWORD_RESET", INVITE_TTL);
  const link = appUrl(`/reset-password?token=${token}&invite=1`);
  await sendMail(
    user.email,
    `You're invited to ${b.appName}`,
    `<p>Hi ${esc(user.fullName)},</p><p>${inviter ? `${esc(inviter.fullName)} has invited you` : "You have been invited"} to join <b>${esc(b.appName)}</b>, the marketing workspace of ${esc(b.companyName)}.</p><p>Set your password to activate your account:</p>${button(link, "Accept invitation")}<p>This invitation expires in 72 hours. Your sign-in email is <b>${esc(user.email)}</b>.</p>`,
  );
}
