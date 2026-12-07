import Link from "next/link";
import type { ReactNode } from "react";
import { Download, Inbox } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { companyWhere, getScope, projectWhere } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { db } from "@/lib/db";
import { pageParams } from "@/lib/api";
import { RESOURCES, type ResourceKey } from "@/lib/seo/defs";
import { listRecords, statusCounts, type ListFilters } from "@/lib/seo/records";
import { Card, EmptyState, PageHeader, Pagination, buttonClass } from "@/components/ui";
import { FilterBar, FilterSelect } from "@/components/filter-bar";
import { cn, humanize, qs } from "@/lib/utils";
import { RecordsTable } from "./records-table";
import { AddRecordButton } from "./add-record";
import { ImportButton } from "./import-dialog";

type SP = Record<string, string | undefined>;

export async function RecordsPage({ resource, searchParams, actions, children, views }: { resource: ResourceKey; searchParams: SP; actions?: ReactNode; children?: ReactNode; views?: { key: string; label: string }[] }) {
  const def = RESOURCES[resource];
  const sp = searchParams;
  const user = await requirePageUser();
  const scope = await getScope(user);
  const active = await getActiveCompanyId(user);
  const companyId = def.scope === "global" ? undefined : sp.companyId === "all" ? undefined : (sp.companyId ?? active);
  const { page, pageSize, skip, take } = pageParams(sp, 25);
  const f: ListFilters = { ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v !== undefined)), companyId } as ListFilters;
  const [{ items, total }, counts, companies, members, projects, websites] = await Promise.all([
    listRecords(user, def, { ...f, skip, take }),
    statusCounts(user, def, f),
    def.scope === "company" ? db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } }) : [],
    def.hasAssignee && !scope.projectIds
      ? db.user.findMany({ where: { isActive: true, ...(companyId ? { companyMemberships: { some: { companyId } } } : scope.all ? {} : { companyMemberships: { some: { companyId: { in: scope.companyIds } } } }) }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } })
      : [],
    def.hasProject ? db.project.findMany({ where: { AND: [projectWhere(scope), companyId ? { companyId } : {}] }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [],
    def.hasWebsite ? db.website.findMany({ where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}] }, select: { id: true, name: true, url: true }, orderBy: { name: "asc" } }) : [],
  ]);
  const totalAll = Object.values(counts).reduce((a, b) => a + b, 0);
  const exportQs = qs(sp, { page: null, companyId: companyId ?? null });
  const base = `/seo/${resource}`;
  const rows = JSON.parse(JSON.stringify(items));

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "SEO", href: "/seo" }, { label: def.title }]}
        title={def.title}
        description={def.description}
        actions={
          <>
            {actions}
            <a href={`/api/v1/seo/${resource}${exportQs}${exportQs ? "&" : "?"}format=xlsx`} className={buttonClass("secondary")}>
              <Download className="size-4" /> Export
            </a>
            <ImportButton resource={resource} defaultCompanyId={companyId} />
            <AddRecordButton resource={resource} defaultCompanyId={companyId} currentUserId={user.id} isMember={user.role === "MEMBER"} />
          </>
        }
      />
      {children}
      {def.statusOptions && (
        <div className="mb-4 flex gap-1 overflow-x-auto pb-1 scrollbar-thin">
          <Link href={`${base}${qs(sp, { status: null, page: null })}`} className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium", !sp.status ? "bg-white text-brand-700 shadow-card ring-1 ring-line" : "text-slate-500 hover:text-ink")}>
            All <span className="ml-1 text-xs text-muted">{totalAll}</span>
          </Link>
          {def.statusOptions.map((s) => (
            <Link key={s} href={`${base}${qs(sp, { status: s, page: null })}`} className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium", sp.status === s ? "bg-white text-brand-700 shadow-card ring-1 ring-line" : "text-slate-500 hover:text-ink")}>
              {humanize(s)} <span className="ml-1 text-xs text-muted">{counts[s] ?? 0}</span>
            </Link>
          ))}
        </div>
      )}
      <Card>
        <FilterBar searchPlaceholder={`Search ${def.title.toLowerCase()}…`} keep={["status", "sort", "dir", "refDomain", "pageSize"]}>
          {def.scope === "company" && <FilterSelect name="companyId" value={companyId ?? "all"} placeholder="All companies" placeholderValue="all" options={companies.map((c) => ({ value: c.id, label: c.name }))} />}
          {def.fields
            .filter((fd) => fd.filter && fd.key !== "status")
            .map((fd) => {
              const options =
                fd.type === "select"
                  ? fd.options!.map((o) => ({ value: o, label: /^[A-Z_]+$/.test(o) ? humanize(o) : o }))
                  : fd.type === "user"
                    ? [{ value: "none", label: "Unassigned" }, ...members.map((m) => ({ value: m.id, label: m.fullName }))]
                    : fd.type === "project"
                      ? projects.map((p) => ({ value: p.id, label: p.name }))
                      : fd.type === "website"
                        ? websites.map((w) => ({ value: w.id, label: w.name }))
                        : [];
              if (fd.type === "user" && !members.length) return null;
              if (fd.type === "site") return null;
              return <FilterSelect key={fd.key} name={fd.key} value={sp[fd.key]} placeholder={`Any ${fd.label.toLowerCase().replace(/ \(.*\)/, "")}`} options={options} />;
            })}
          {views && <FilterSelect name="view" value={sp.view} placeholder="All records" options={views.map((v) => ({ value: v.key, label: v.label }))} />}
        </FilterBar>
        {rows.length ? (
          <>
            <RecordsTable resource={resource} rows={rows} currentUserId={user.id} isMember={user.role === "MEMBER"} defaultCompanyId={companyId} />
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `${base}${qs(sp, { page: p })}`} />
          </>
        ) : (
          <EmptyState
            icon={<Inbox className="size-5" />}
            title={total > 0 ? "This page is empty" : `No ${def.title.toLowerCase()} yet`}
            description={total > 0 ? undefined : `Add your first ${def.singular}, or import a CSV/Excel file.`}
            action={total > 0 ? <Link className={buttonClass("secondary")} href={`${base}${qs(sp, { page: null })}`}>Back to first page</Link> : undefined}
          />
        )}
      </Card>
    </>
  );
}
