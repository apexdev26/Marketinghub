import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { companyWhere, getScope, projectWhere } from "@/lib/auth/scope";
import { CAMPAIGN_TYPES } from "@/lib/seo/defs";
import { CATEGORIES, SECTION_KEYS, SECTIONS } from "./catalogue";

/** Choices for the report builder / schedule form, limited to what the user can access. */
export async function reportOptions(user: SessionUser) {
  const scope = await getScope(user);
  const companies = await db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } });
  const ids = companies.map((c) => c.id);
  const [websites, projects, users] = await Promise.all([
    db.website.findMany({ where: { companyId: { in: ids } }, select: { id: true, name: true, companyId: true }, orderBy: { name: "asc" } }),
    db.project.findMany({ where: { AND: [projectWhere(scope), { companyId: { in: ids } }] }, select: { id: true, name: true, companyId: true }, orderBy: { name: "asc" } }),
    scope.role === "MEMBER"
      ? db.user.findMany({ where: { id: user.id }, select: { id: true, fullName: true } })
      : db.user.findMany({ where: { isActive: true, ...(scope.all ? {} : { OR: [{ companyMemberships: { some: { companyId: { in: ids } } } }, { managedCompanies: { some: { id: { in: ids } } } }] }) }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }),
  ]);
  return {
    companies,
    websites,
    projects,
    users: users.map((u) => ({ id: u.id, name: u.fullName })),
    campaigns: [...CAMPAIGN_TYPES],
    categories: CATEGORIES.map((c) => ({ key: c.key, label: c.label, sections: c.sections as string[] })),
    sections: SECTION_KEYS.map((k) => ({ key: k, label: SECTIONS[k].label })),
    canAll: scope.role !== "MEMBER",
    canOthers: scope.role !== "MEMBER",
    meId: user.id,
  };
}
