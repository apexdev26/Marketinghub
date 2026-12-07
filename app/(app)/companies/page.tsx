import Link from "next/link";
import { Building2, FolderKanban, Globe2, ListTodo, Users } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listCompanies } from "@/lib/services/companies";
import { pageParams } from "@/lib/api";
import { db } from "@/lib/db";
import { Card, EmptyState, PageHeader, Pagination } from "@/components/ui";
import { FilterBar } from "@/components/filter-bar";
import { CompanyFormButton } from "@/components/forms/company-form";
import { qs } from "@/lib/utils";

export const metadata = { title: "Companies" };

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const { page, pageSize, skip, take } = pageParams(sp, 24);
  const [{ items, total }, managers] = await Promise.all([
    listCompanies(user, { q: sp.q, skip, take }),
    can(user.role, "company.create") ? db.user.findMany({ where: { role: { in: ["MANAGER", "SUPER_ADMIN"] }, isActive: true }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }) : [],
  ]);
  return (
    <>
      <PageHeader
        title="Companies"
        description={user.role === "SUPER_ADMIN" ? "All client companies managed by the team." : "Companies you are assigned to."}
        actions={can(user.role, "company.create") && <CompanyFormButton label="New company" managers={managers} canSetManager />}
      />
      <Card className="mb-5">
        <FilterBar searchPlaceholder="Search companies by name or website…" />
      </Card>
      {items.length === 0 ? (
        <Card>
          <EmptyState icon={<Building2 className="size-5" />} title={sp.q ? "No companies match your search" : "No companies yet"} description={user.role === "MEMBER" ? "Ask your manager to add you to a company." : undefined} />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((c) => (
              <Link key={c.id} href={`/companies/${c.id}`} className="group">
                <Card className="h-full p-5 transition-shadow group-hover:shadow-md">
                  <div className="flex items-start gap-3">
                    {c.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.logoUrl} alt="" className="size-11 rounded-lg border border-line object-contain" />
                    ) : (
                      <span className="flex size-11 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 text-base font-semibold text-white">{c.name[0]}</span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink group-hover:text-brand-700">{c.name}</p>
                      <p className="truncate text-xs text-muted">{c.businessCategory ?? "—"}</p>
                      {c.website && <p className="mt-0.5 truncate text-xs text-brand-600">{c.website.replace(/^https?:\/\//, "")}</p>}
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-4 gap-2 border-t border-line pt-3 text-center text-xs text-muted">
                    {[
                      [Globe2, c._count.websites, "Sites"],
                      [FolderKanban, c._count.projects, "Projects"],
                      [ListTodo, c._count.tasks, "Tasks"],
                      [Users, c._count.members, "Team"],
                    ].map(([Icon, n, l]) => {
                      const I = Icon as typeof Globe2;
                      return (
                        <div key={l as string}>
                          <I className="mx-auto mb-0.5 size-3.5 text-slate-400" />
                          <span className="block font-semibold text-ink">{n as number}</span>
                          {l as string}
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-3 text-xs text-muted">Manager: <span className="font-medium text-slate-700">{c.manager?.fullName ?? "Unassigned"}</span></p>
                </Card>
              </Link>
            ))}
          </div>
          <Card className="mt-4">
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/companies${qs(sp, { page: p })}`} />
          </Card>
        </>
      )}
    </>
  );
}
