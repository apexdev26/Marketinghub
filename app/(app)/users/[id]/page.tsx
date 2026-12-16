import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getUserProfile } from "@/lib/services/users";
import { ApiError } from "@/lib/errors";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { UserFormButton } from "@/components/forms/user-form";
import { UserProfileView } from "@/components/user-profile-view";
import { ResendInvite, UserSecurityActions } from "@/components/forms/user-security-actions";

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await requirePageUser();
  const u = await getUserProfile(viewer, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const admin = can(viewer.role, "user.manage");
  const [companies, managers] = admin
    ? await Promise.all([
        db.company.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
        db.user.findMany({ where: { role: { in: ["MANAGER", "SUPER_ADMIN"] }, isActive: true }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }),
      ])
    : [[], []];
  const twoFactor = viewer.role === "SUPER_ADMIN" ? !!(await db.user.findUnique({ where: { id: u.id }, select: { twoFactorEnabled: true } }))?.twoFactorEnabled : false;
  return (
    <>
      <PageHeader breadcrumb={[{ label: "Team", href: "/users" }, { label: u.fullName }]} title="Team member profile" />
      <UserProfileView
        u={u}
        actions={
          admin && (
            <>
              <UserFormButton
                variant="secondary"
                label="Edit user"
                isSelf={viewer.id === u.id}
                companies={companies}
                managers={managers}
                initial={{ ...u, companyIds: u.companyMemberships.map((m) => m.company.id) }}
              />
              {!u.lastLoginAt && u.isActive && viewer.id !== u.id && <ResendInvite userId={u.id} email={u.email} />}
              {viewer.role === "SUPER_ADMIN" && viewer.id !== u.id && <UserSecurityActions userId={u.id} name={u.fullName} twoFactor={twoFactor} />}
            </>
          )
        }
      />
    </>
  );
}
