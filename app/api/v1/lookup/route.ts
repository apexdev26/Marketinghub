import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { companyWhere, getScope, projectWhere } from "@/lib/auth/scope";

/** Options for searchable dropdowns: companies, and for a company its projects, websites and members. */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  const scope = await getScope(user);
  const companyId = req.nextUrl.searchParams.get("companyId");
  const companies = await db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } });
  if (!companyId || !companies.some((c) => c.id === companyId)) return { companies, projects: [], websites: [], members: [] };
  const [projects, websites, members] = await Promise.all([
    db.project.findMany({ where: { AND: [projectWhere(scope), { companyId }] }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.website.findMany({ where: { companyId }, select: { id: true, name: true, url: true }, orderBy: { name: "asc" } }),
    db.user.findMany({
      // Company members plus super admins (who can be assigned or review anywhere).
      where: { isActive: true, OR: [{ companyMemberships: { some: { companyId } } }, { role: "SUPER_ADMIN" }] },
      select: { id: true, fullName: true, role: true, designation: true },
      orderBy: { fullName: "asc" },
    }),
  ]);
  return { companies, projects, websites, members };
});
