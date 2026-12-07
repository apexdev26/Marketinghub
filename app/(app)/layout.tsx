import { requirePageUser } from "@/lib/auth/session";
import { companyWhere, getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { AppShell } from "@/components/layout/app-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const scope = await getScope(user);
  const [companies, unread, activeCompanyId] = await Promise.all([
    db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    getActiveCompanyId(user),
  ]);
  return (
    <AppShell
      role={user.role}
      companies={companies}
      activeCompanyId={activeCompanyId}
      unread={unread}
      user={{ fullName: user.fullName, email: user.email, avatarUrl: user.avatarUrl, roleLabel: ROLE_LABEL[user.role] }}
    >
      {children}
    </AppShell>
  );
}
