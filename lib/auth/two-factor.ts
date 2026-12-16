import "server-only";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { decrypt, encrypt, randomToken, sha256 } from "@/lib/crypto";
import { badRequest, unauthorized } from "@/lib/errors";
import { rateLimit } from "@/lib/api";
import { audit } from "@/lib/services/audit";
import { verifyPassword } from "./password";
import { getBranding } from "@/lib/branding";
import { newRecoveryCodes, newSecret, normRecovery, otpauthUrl, verifyTotp } from "./totp";

const TICKET_MINUTES = 5;

async function checkPassword(userId: string, password: string) {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(password, u.passwordHash))) throw badRequest("Your password is incorrect");
  return u;
}

/** Step 1: create a secret (stored encrypted, not active yet) and return it with a QR code for the app. */
export async function startSetup(userId: string, password: string) {
  await rateLimit(`2fa-setup:${userId}`, 10, 60 * 60_000);
  const u = await checkPassword(userId, password);
  if (u.twoFactorEnabled) throw badRequest("Two-factor authentication is already on");
  const secret = newSecret();
  await db.user.update({ where: { id: userId }, data: { twoFactorSecret: encrypt(secret), twoFactorLastStep: null } });
  const url = otpauthUrl(secret, u.email, (await getBranding()).appName);
  return { secret, otpauthUrl: url, qrSvg: await QRCode.toString(url, { type: "svg", margin: 1, width: 192 }) };
}

/** Step 2: confirm with a code from the app → enabled; returns recovery codes (shown once, stored hashed). */
export async function enable(userId: string, sessionId: string, code: string) {
  await rateLimit(`2fa-enable:${userId}`, 10, 15 * 60_000);
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (u.twoFactorEnabled) throw badRequest("Two-factor authentication is already on");
  if (!u.twoFactorSecret) throw badRequest("Start the setup first");
  const step = verifyTotp(decrypt(u.twoFactorSecret), code);
  if (step == null) throw badRequest("That code isn't valid — check your phone's time and try the current code");
  const codes = newRecoveryCodes();
  await db.user.update({ where: { id: userId }, data: { twoFactorEnabled: true, twoFactorEnabledAt: new Date(), twoFactorLastStep: step, twoFactorRecovery: codes.map((c) => sha256(normRecovery(c))) } });
  // Other sessions were signed in with the password only — sign them out.
  await db.session.deleteMany({ where: { userId, NOT: { id: sessionId } } });
  await audit({ userId, action: "auth.2fa_enable", entityType: "User", entityId: userId, summary: "Turned on two-factor authentication" });
  return { recoveryCodes: codes };
}

/** Check an authenticator code or an unused recovery code (consumed on use). */
export async function verifySecondFactor(userId: string, code: string): Promise<"totp" | "recovery" | null> {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!u.twoFactorEnabled || !u.twoFactorSecret) return null;
  const step = verifyTotp(decrypt(u.twoFactorSecret), code, { lastStep: u.twoFactorLastStep });
  if (step != null) {
    // Conditional update: two parallel requests with the same code can't both succeed.
    const w = await db.user.updateMany({ where: { id: userId, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] }, data: { twoFactorLastStep: step } });
    return w.count ? "totp" : null;
  }
  const h = sha256(normRecovery(code));
  if (normRecovery(code).length === 12 && u.twoFactorRecovery.includes(h)) {
    const w = await db.$executeRaw`UPDATE "User" SET "twoFactorRecovery" = array_remove("twoFactorRecovery", ${h}) WHERE "id" = ${userId} AND ${h} = ANY("twoFactorRecovery")`;
    if (!w) return null;
    await audit({ userId, action: "auth.2fa_recovery_used", entityType: "User", entityId: userId, summary: `Signed in with a recovery code (${u.twoFactorRecovery.length - 1} left)` });
    return "recovery";
  }
  return null;
}

export async function disable(userId: string, password: string, code: string) {
  await rateLimit(`2fa-disable:${userId}`, 10, 15 * 60_000);
  await checkPassword(userId, password);
  if (!(await verifySecondFactor(userId, code))) throw badRequest("That code isn't valid");
  await db.user.update({ where: { id: userId }, data: { twoFactorEnabled: false, twoFactorEnabledAt: null, twoFactorSecret: null, twoFactorLastStep: null, twoFactorRecovery: [] } });
  await audit({ userId, action: "auth.2fa_disable", entityType: "User", entityId: userId, summary: "Turned off two-factor authentication" });
  return { ok: true };
}

export async function regenerateRecovery(userId: string, password: string, code: string) {
  await rateLimit(`2fa-disable:${userId}`, 10, 15 * 60_000);
  await checkPassword(userId, password);
  if (!(await verifySecondFactor(userId, code))) throw badRequest("That code isn't valid");
  const codes = newRecoveryCodes();
  await db.user.update({ where: { id: userId }, data: { twoFactorRecovery: codes.map((c) => sha256(normRecovery(c))) } });
  await audit({ userId, action: "auth.2fa_recovery_regenerate", entityType: "User", entityId: userId, summary: "Generated new recovery codes" });
  return { recoveryCodes: codes };
}

/** Super Admin: turn 2FA off for a user who lost their phone and recovery codes, and sign them out everywhere. */
export async function adminReset(adminId: string, userId: string) {
  const u = await db.user.update({ where: { id: userId }, data: { twoFactorEnabled: false, twoFactorEnabledAt: null, twoFactorSecret: null, twoFactorLastStep: null, twoFactorRecovery: [] } });
  await db.session.deleteMany({ where: { userId } });
  await audit({ userId: adminId, action: "auth.2fa_admin_reset", entityType: "User", entityId: userId, summary: `Reset two-factor authentication for ${u.fullName}` });
  return { ok: true };
}

// ── Login challenge: password OK → short-lived ticket → code → session ──

export async function issueLoginTicket(userId: string) {
  const ticket = randomToken();
  await db.verificationToken.create({ data: { tokenHash: sha256(ticket), type: "TWO_FACTOR_LOGIN", userId, expiresAt: new Date(Date.now() + TICKET_MINUTES * 60_000) } });
  return ticket;
}

/** Returns the user id when the ticket is valid and the code is right; the ticket is consumed on success. */
export async function completeLogin(ticket: string, code: string) {
  const t = await db.verificationToken.findUnique({ where: { tokenHash: sha256(ticket) } });
  if (!t || t.type !== "TWO_FACTOR_LOGIN" || t.usedAt || t.expiresAt < new Date()) throw unauthorized("Your sign-in expired — enter your password again");
  // Per account, so a stolen password can't be paired with unlimited code guesses.
  await rateLimit(`2fa-login:${t.userId}`, 8, 15 * 60_000);
  const how = await verifySecondFactor(t.userId, code);
  if (!how) throw unauthorized("That code isn't valid");
  const used = await db.verificationToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!used.count) throw unauthorized("Your sign-in expired — enter your password again");
  return { userId: t.userId, how };
}
