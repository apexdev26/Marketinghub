import Link from "next/link";
import { Download, Users } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listUsers } from "@/lib/services/users";
import { pageParams } from "@/lib/api";
import { db } from "@/lib/db";
import { Avatar, Badge, Card, EmptyState, PageHeader, Pagination, RoleBadge, Table, Td, Th, buttonClass } from "@/components/ui";
import { FilterBar, FilterSelect } from "@/components/filter-bar";
import { UserFormButton } from "@/components/forms/user-form";
import { qs, timeAgo } from "@/lib/utils";

export const metadata = { title: "Team" };

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const admin = can(user.role, "user.manage");
  const { page, pageSize, skip, take } = pageParams(sp);
  const [{ items, total }, companies, managers] = await Promise.all([
    listUsers(user, { q: sp.q, role: sp.role, status: sp.status, companyId: sp.companyId, skip, take }),
    admin ? db.company.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [],
    admin ? db.user.findMany({ where: { role: { in: ["MANAGER", "SUPER_ADMIN"] }, isActive: true }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }) : [],
  ]);
  const exportQs = qs(sp, { page: null });
  return (
    <>
      <PageHeader
        title="Team"
        description={admin ? "Manage users, roles and company access." : "People you work with."}
        actions={
          <>
            <a className={buttonClass("secondary")} href={`/api/v1/users${exportQs}${exportQs ? "&" : "?"}format=xlsx`}>
              <Download className="size-4" /> Export
            </a>
            {admin && <UserFormButton label="Add user" companies={companies} managers={managers} />}
          </>
        }
      />
      <Card>
        <FilterBar searchPlaceholder="Search by name, email or designation…">
          <FilterSelect name="role" value={sp.role} placeholder="All roles" options={[{ value: "SUPER_ADMIN", label: "Super Admin" }, { value: "MANAGER", label: "Manager" }, { value: "MEMBER", label: "Team Member" }]} />
          <FilterSelect name="status" value={sp.status} placeholder="Any status" options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} />
          {admin && <FilterSelect name="companyId" value={sp.companyId} placeholder="All companies" options={companies.map((c) => ({ value: c.id, label: c.name }))} />}
        </FilterBar>
        {items.length ? (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Role</Th>
                  <Th>Department</Th>
                  <Th>Companies</Th>
                  <Th>Status</Th>
                  <Th>Last login</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <Td>
                      <Link href={`/users/${u.id}`} className="flex items-center gap-3">
                        <Avatar name={u.fullName} src={u.avatarUrl} size={32} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium hover:text-brand-600">{u.fullName}</span>
                          <span className="block truncate text-xs text-muted">{u.email}</span>
                        </span>
                      </Link>
                    </Td>
                    <Td>
                      <RoleBadge role={u.role} />
                    </Td>
                    <Td className="text-sm text-slate-600">
                      {u.designation ?? "—"}
                      {u.department && <span className="block text-xs text-muted">{u.department}</span>}
                    </Td>
                    <Td className="max-w-[240px] text-xs text-slate-600">
                      <span className="line-clamp-2">{u.role === "SUPER_ADMIN" ? "All companies" : u.companyMemberships.map((m) => m.company.name).join(", ") || "—"}</span>
                    </Td>
                    <Td>{u.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</Td>
                    <Td className="whitespace-nowrap text-xs text-muted">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : "Never"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/users${qs(sp, { page: p })}`} />
          </>
        ) : (
          <EmptyState icon={<Users className="size-5" />} title="No users found" />
        )}
      </Card>
    </>
  );
}
