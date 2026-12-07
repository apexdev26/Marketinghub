import "server-only";
import type { z } from "zod";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, companyWhere, getScope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import type { companySchema, websiteSchema } from "@/lib/validation";
import { audit, diff } from "./audit";

type CompanyInput = z.infer<typeof companySchema>;

function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 60) || "company"
  );
}

async function uniqueSlug(name: string) {
  const base = slugify(name);
  let slug = base;
  for (let i = 2; await db.company.findUnique({ where: { slug } }); i++) slug = `${base}-${i}`;
  return slug;
}

export async function listCompanies(user: SessionUser, opts: { q?: string; skip?: number; take?: number } = {}) {
  const scope = await getScope(user);
  const where = {
    ...companyWhere(scope),
    ...(opts.q ? { OR: [{ name: { contains: opts.q.replace(/\u0000/g, ""), mode: "insensitive" as const } }, { website: { contains: opts.q.replace(/\u0000/g, ""), mode: "insensitive" as const } }] } : {}),
  };
  const [items, total] = await Promise.all([
    db.company.findMany({
      where,
      orderBy: { name: "asc" },
      skip: opts.skip,
      take: opts.take,
      include: {
        manager: { select: { id: true, fullName: true } },
        _count: { select: { websites: true, projects: true, members: true, tasks: true } },
      },
    }),
    db.company.count({ where }),
  ]);
  return { items, total };
}

export async function getCompany(user: SessionUser, id: string) {
  const scope = await getScope(user);
  assertCompany(scope, id);
  const company = await db.company.findFirst({
    where: { id, archivedAt: null },
    include: {
      manager: { select: { id: true, fullName: true, email: true } },
      websites: { orderBy: { name: "asc" } },
      members: { include: { user: { select: { id: true, fullName: true, email: true, role: true, designation: true, avatarUrl: true } } } },
      integrations: { select: { id: true, provider: true, status: true, label: true, lastSyncedAt: true } },
    },
  });
  if (!company) throw notFound("Company");
  return company;
}

export async function createCompany(user: SessionUser, input: CompanyInput) {
  if (!can(user.role, "company.create")) throw forbidden();
  const company = await db.company.create({
    data: { ...input, slug: await uniqueSlug(input.name) },
  });
  if (input.managerId) {
    await db.companyMember.upsert({
      where: { companyId_userId: { companyId: company.id, userId: input.managerId } },
      create: { companyId: company.id, userId: input.managerId },
      update: {},
    });
  }
  await audit({ userId: user.id, action: "company.create", entityType: "Company", entityId: company.id, companyId: company.id, summary: `Created company ${company.name}`, after: input });
  return company;
}

export async function updateCompany(user: SessionUser, id: string, input: Partial<CompanyInput>) {
  const scope = await getScope(user);
  assertManages(scope, id);
  const before = await db.company.findUniqueOrThrow({ where: { id } });
  // Only super admins may reassign the company manager.
  if (input.managerId !== undefined && input.managerId !== before.managerId && user.role !== "SUPER_ADMIN") throw forbidden();
  const updated = await db.company.update({ where: { id }, data: input });
  const d = diff(before as unknown as Record<string, unknown>, input as Record<string, unknown>);
  if (input.managerId) {
    await db.companyMember.upsert({
      where: { companyId_userId: { companyId: id, userId: input.managerId } },
      create: { companyId: id, userId: input.managerId },
      update: {},
    });
  }
  if (d.changed) await audit({ userId: user.id, action: "company.update", entityType: "Company", entityId: id, companyId: id, summary: `Updated ${updated.name}`, before: d.before, after: d.after });
  return updated;
}

/** Soft delete: archives the company and hides it everywhere. */
export async function archiveCompany(user: SessionUser, id: string) {
  if (!can(user.role, "company.delete")) throw forbidden();
  const c = await db.company.update({ where: { id }, data: { archivedAt: new Date(), isActive: false } });
  await audit({ userId: user.id, action: "company.archive", entityType: "Company", entityId: id, companyId: id, summary: `Archived company ${c.name}` });
}

export async function setCompanyMembers(user: SessionUser, companyId: string, userIds: string[]) {
  const scope = await getScope(user);
  assertManages(scope, companyId);
  // Team composition is controlled by super admins and the company's own assigned manager only.
  if (user.role !== "SUPER_ADMIN") {
    const c = await db.company.findUnique({ where: { id: companyId }, select: { managerId: true } });
    if (c?.managerId !== user.id) throw forbidden("Only the company's assigned manager or a super admin can change its team");
  }
  userIds = [...new Set(userIds)];
  const valid = await db.user.count({ where: { id: { in: userIds }, isActive: true } });
  if (valid !== userIds.length) throw badRequest("One or more selected users don't exist or are inactive");
  const existing = await db.companyMember.findMany({ where: { companyId } });
  const before = existing.map((m) => m.userId);
  const toAdd = userIds.filter((u) => !before.includes(u));
  const toRemove = before.filter((u) => !userIds.includes(u));
  await db.$transaction([
    db.companyMember.deleteMany({ where: { companyId, userId: { in: toRemove } } }),
    db.companyMember.createMany({ data: toAdd.map((userId) => ({ companyId, userId })), skipDuplicates: true }),
    // Removing someone from a company also removes their project assignments there.
    db.projectAssignment.deleteMany({ where: { userId: { in: toRemove }, project: { companyId } } }),
  ]);
  await audit({ userId: user.id, action: "company.members", entityType: "Company", entityId: companyId, companyId, before, after: userIds, summary: `Updated team (+${toAdd.length} / -${toRemove.length})` });
}

// ── Websites ──
export async function createWebsite(user: SessionUser, companyId: string, input: z.infer<typeof websiteSchema>) {
  const scope = await getScope(user);
  assertManages(scope, companyId);
  const w = await db.website.create({ data: { ...input, companyId } });
  await audit({ userId: user.id, action: "website.create", entityType: "Website", entityId: w.id, companyId, summary: `Added website ${w.url}`, after: input });
  return w;
}

export async function updateWebsite(user: SessionUser, id: string, input: Partial<z.infer<typeof websiteSchema>>) {
  const before = await db.website.findUnique({ where: { id } });
  if (!before) throw notFound("Website");
  assertManages(await getScope(user), before.companyId);
  const w = await db.website.update({ where: { id }, data: input });
  const d = diff(before as unknown as Record<string, unknown>, input as Record<string, unknown>);
  if (d.changed) await audit({ userId: user.id, action: "website.update", entityType: "Website", entityId: id, companyId: before.companyId, before: d.before, after: d.after });
  return w;
}

export async function deleteWebsite(user: SessionUser, id: string) {
  const w = await db.website.findUnique({ where: { id } });
  if (!w) throw notFound("Website");
  assertManages(await getScope(user), w.companyId);
  await db.website.delete({ where: { id } });
  await audit({ userId: user.id, action: "website.delete", entityType: "Website", entityId: id, companyId: w.companyId, summary: `Removed website ${w.url}`, before: w });
}

export async function listWebsites(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  return db.website.findMany({
    where: { company: companyWhere(scope), ...(companyId ? { companyId } : {}) },
    orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
    include: { company: { select: { id: true, name: true } } },
  });
}
