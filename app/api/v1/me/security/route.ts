import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { disable, enable, regenerateRecovery, startSetup } from "@/lib/auth/two-factor";

/** GET /me/security — two-factor status and active sessions (this browser marked `current`). */
export const GET = withApi(async () => {
  const me = await requireUser();
  const [u, sessions] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: me.id }, select: { twoFactorEnabled: true, twoFactorEnabledAt: true, twoFactorRecovery: true } }),
    db.session.findMany({ where: { userId: me.id, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, select: { id: true, userAgent: true, ip: true, createdAt: true, lastSeenAt: true } }),
  ]);
  return { twoFactor: { enabled: u.twoFactorEnabled, enabledAt: u.twoFactorEnabledAt, recoveryCodesLeft: u.twoFactorRecovery.length }, sessions: sessions.map((s) => ({ ...s, current: s.id === me.sessionId })) };
});

const pw = z.string().min(1).max(200);
const code = z.string().trim().min(6).max(20);

/**
 * POST /me/security?action=
 *   2fa-setup {password}            → secret + QR (not active until confirmed)
 *   2fa-enable {code}               → on; returns recovery codes once; other sessions signed out
 *   2fa-disable {password, code}    → off (code: authenticator or recovery code)
 *   2fa-recovery {password, code}   → new recovery codes
 *   revoke {sessionId}              → sign out one session · revoke-others → every session but this one
 */
export const POST = withApi(async (req) => {
  const me = await requireUser();
  const action = req.nextUrl.searchParams.get("action");
  switch (action) {
    case "2fa-setup":
      return startSetup(me.id, (await parseBody(req, z.object({ password: pw }))).password);
    case "2fa-enable":
      return enable(me.id, me.sessionId, (await parseBody(req, z.object({ code }))).code);
    case "2fa-disable": {
      const b = await parseBody(req, z.object({ password: pw, code }));
      return disable(me.id, b.password, b.code);
    }
    case "2fa-recovery": {
      const b = await parseBody(req, z.object({ password: pw, code }));
      return regenerateRecovery(me.id, b.password, b.code);
    }
    case "revoke": {
      const { sessionId } = await parseBody(req, z.object({ sessionId: z.string().min(1).max(40) }));
      const w = await db.session.deleteMany({ where: { id: sessionId, userId: me.id } });
      if (!w.count) throw notFound("Session");
      await audit({ userId: me.id, action: "auth.session_revoke", entityType: "User", entityId: me.id, summary: sessionId === me.sessionId ? "Signed out" : "Signed out another session" });
      return { ok: true };
    }
    case "revoke-others": {
      const w = await db.session.deleteMany({ where: { userId: me.id, NOT: { id: me.sessionId } } });
      await audit({ userId: me.id, action: "auth.session_revoke", entityType: "User", entityId: me.id, summary: `Signed out ${w.count} other session(s)` });
      return { revoked: w.count };
    }
    default:
      throw notFound("Action");
  }
});
