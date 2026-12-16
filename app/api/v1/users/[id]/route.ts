import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { userSchema } from "@/lib/validation";
import { getUserProfile, resendInvitation, updateUser } from "@/lib/services/users";
import { db } from "@/lib/db";
import { forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { adminReset } from "@/lib/auth/two-factor";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getUserProfile(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser("user.manage");
  const u = await updateUser(user, params.id, await parseBody(req, userSchema.partial()));
  return { id: u.id };
});

/** POST /users/:id?action=reset-2fa | sign-out — Super Admin: turn off a locked-out user's 2FA / end all their sessions. */
export const POST = withApi<P>(async (req, { params }) => {
  if (req.nextUrl.searchParams.get("action") === "resend-invite") {
    const actor = await requireUser("user.manage");
    await rateLimit(`invite:${actor.id}`, 30, 60 * 60_000);
    return resendInvitation(actor, params.id);
  }
  const admin = await requireUser();
  if (admin.role !== "SUPER_ADMIN") throw forbidden("Only Super Admins can do this");
  const target = await db.user.findUnique({ where: { id: params.id }, select: { id: true, fullName: true } });
  if (!target) throw notFound("User");
  const action = req.nextUrl.searchParams.get("action");
  if (action === "reset-2fa") return adminReset(admin.id, target.id);
  if (action === "sign-out") {
    const w = await db.session.deleteMany({ where: { userId: target.id } });
    await audit({ userId: admin.id, action: "auth.admin_sign_out", entityType: "User", entityId: target.id, summary: `Signed ${target.fullName} out of ${w.count} session(s)` });
    return { revoked: w.count };
  }
  throw notFound("Action");
});
