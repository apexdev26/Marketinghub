import { requirePageUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getUserProfile } from "@/lib/services/users";
import { PageHeader } from "@/components/ui";
import { UserProfileView } from "@/components/user-profile-view";
import { ProfileForms } from "./profile-forms";
import { SecurityPanel } from "./security-panel";

export const metadata = { title: "My profile" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ recovery?: string }> }) {
  const me = await requirePageUser();
  const [u, sec, sessions, sp] = await Promise.all([
    getUserProfile(me, me.id),
    db.user.findUniqueOrThrow({ where: { id: me.id }, select: { twoFactorEnabled: true, twoFactorEnabledAt: true, twoFactorRecovery: true } }),
    db.session.findMany({ where: { userId: me.id, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, select: { id: true, userAgent: true, ip: true, createdAt: true, lastSeenAt: true } }),
    searchParams,
  ]);
  const security = {
    twoFactor: { enabled: sec.twoFactorEnabled, enabledAt: sec.twoFactorEnabledAt?.toISOString() ?? null, recoveryCodesLeft: sec.twoFactorRecovery.length },
    sessions: sessions.map((s) => ({ ...s, createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), current: s.id === me.sessionId })),
  };
  return (
    <>
      <PageHeader title="My profile" description="Your details, performance and account security." />
      <UserProfileView u={u} />
      <ProfileForms initial={{ fullName: u.fullName, phone: u.phone, avatarUrl: u.avatarUrl }} verified={!!u.emailVerifiedAt} />
      <SecurityPanel initial={security} lowRecovery={sp.recovery === "low"} />
    </>
  );
}
