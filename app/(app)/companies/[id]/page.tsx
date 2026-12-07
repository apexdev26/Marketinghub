import Link from "next/link";
import { notFound } from "next/navigation";
import { FolderKanban, Globe2, Plug, Users } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getCompany } from "@/lib/services/companies";
import { listProjects } from "@/lib/services/projects";
import { ApiError } from "@/lib/errors";
import { db } from "@/lib/db";
import { providerByKey } from "@/lib/integrations/registry";
import { Avatar, Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, RoleBadge, StatusBadge, Tabs } from "@/components/ui";
import { CompanyFormButton } from "@/components/forms/company-form";
import { ProjectFormButton } from "@/components/forms/project-form";
import { NewTaskButton } from "@/components/forms/task-form";
import { ProjectsTable } from "@/components/projects-table";
import { AddWebsiteButton, ArchiveCompanyButton, TeamEditor, WebsiteRow } from "./company-client";
import { fmtDateTime } from "@/lib/utils";

export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, { tab = "overview" }] = await Promise.all([params, searchParams]);
  const user = await requirePageUser();
  const company = await getCompany(user, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const canManage = user.role !== "MEMBER";
  const canEditTeam = user.role === "SUPER_ADMIN" || company.managerId === user.id;
  const [{ items: projects }, managers, allUsers, taskCounts] = await Promise.all([
    listProjects(user, { companyId: id, take: 100 }),
    user.role === "SUPER_ADMIN" ? db.user.findMany({ where: { role: { in: ["MANAGER", "SUPER_ADMIN"] }, isActive: true }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }) : [],
    canEditTeam ? db.user.findMany({ where: { isActive: true }, select: { id: true, fullName: true, role: true, designation: true }, orderBy: { fullName: "asc" } }) : [],
    db.task.groupBy({ by: ["status"], where: { companyId: id }, _count: true }),
  ]);
  const count = (s: string) => taskCounts.find((t) => t.status === s)?._count ?? 0;
  const base = `/companies/${id}`;

  const profile: [string, React.ReactNode][] = [
    ["Business category", company.businessCategory],
    ["Website", company.website && <a key="w" href={company.website} target="_blank" rel="noreferrer noopener" className="text-brand-600 hover:underline">{company.website}</a>],
    ["Primary contact", company.primaryContact],
    ["Email", company.email],
    ["Phone", company.phone],
    ["Address", company.address],
    ["Target country", company.targetCountry],
    ["Target locations", company.targetLocations.length ? company.targetLocations.join(", ") : null],
    ["Assigned manager", company.manager?.fullName],
  ];

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Companies", href: "/companies" }, { label: company.name }]}
        title={
          <span className="flex items-center gap-3">
            {company.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={company.logoUrl} alt="" className="size-9 rounded-lg border border-line object-contain" />
            ) : (
              <span className="flex size-9 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 text-sm font-semibold text-white">{company.name[0]}</span>
            )}
            {company.name}
          </span>
        }
        actions={
          <>
            {user.role === "SUPER_ADMIN" && <ArchiveCompanyButton id={company.id} name={company.name} />}
            {canManage && <CompanyFormButton variant="secondary" label="Edit company" initial={company} managers={managers} canSetManager={user.role === "SUPER_ADMIN"} />}
            <NewTaskButton canAssign={can(user.role, "task.assign")} currentUserId={user.id} defaultCompanyId={company.id} />
          </>
        }
      />

      <Tabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "websites", label: "Websites", href: `${base}?tab=websites`, count: company.websites.length },
          { key: "projects", label: "Projects", href: `${base}?tab=projects`, count: projects.length },
          { key: "team", label: "Team", href: `${base}?tab=team`, count: company.members.length },
          { key: "integrations", label: "Connected accounts", href: `${base}?tab=integrations`, count: company.integrations.length },
        ]}
      />

      {tab === "overview" && (
        <div className="grid gap-6 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Company profile" />
            <dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2">
              {profile.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-muted">{k}</dt>
                  <dd className="mt-0.5 text-sm font-medium text-slate-700">{v || "—"}</dd>
                </div>
              ))}
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Marketing objectives</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-sm text-slate-700">{company.marketingObjectives || "—"}</dd>
              </div>
            </dl>
          </Card>
          <Card>
            <CardHeader title="Work summary" action={<Link href={`/tasks?companyId=${id}`} className="text-xs font-medium text-brand-600">View tasks</Link>} />
            <ul className="divide-y divide-line text-sm">
              {[
                ["Not started", count("NOT_STARTED")],
                ["In progress", count("IN_PROGRESS")],
                ["Under review", count("UNDER_REVIEW")],
                ["Revision required", count("REVISION_REQUIRED")],
                ["Completed", count("COMPLETED")],
              ].map(([l, n]) => (
                <li key={l} className="flex justify-between px-5 py-2.5">
                  <span className="text-slate-600">{l}</span>
                  <span className="font-semibold">{n}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {tab === "websites" && (
        <Card>
          <CardHeader title="Websites" description="Each company can manage multiple websites." action={canManage && <AddWebsiteButton companyId={id} />} />
          {company.websites.length ? (
            <ul className="divide-y divide-line">{company.websites.map((w) => <WebsiteRow key={w.id} w={w} canManage={canManage} />)}</ul>
          ) : (
            <EmptyState icon={<Globe2 className="size-5" />} title="No websites yet" />
          )}
        </Card>
      )}

      {tab === "projects" && (
        <Card>
          <CardHeader title="Marketing projects" action={canManage && <ProjectFormButton size="sm" label="New project" initial={{ companyId: id }} />} />
          {projects.length ? <ProjectsTable items={projects} showCompany={false} /> : <EmptyState icon={<FolderKanban className="size-5" />} title="No projects yet" />}
        </Card>
      )}

      {tab === "team" && (
        <Card>
          <CardHeader title="Team" description="People who can access this company" action={canEditTeam && <TeamEditor companyId={id} users={allUsers} memberIds={company.members.map((m) => m.user.id)} />} />
          {company.members.length ? (
            <ul className="divide-y divide-line">
              {company.members.map(({ user: m }) => (
                <li key={m.id} className="flex items-center gap-3 px-5 py-3">
                  <Avatar name={m.fullName} src={m.avatarUrl} size={32} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/users/${m.id}`} className="text-sm font-medium hover:text-brand-600">
                      {m.fullName}
                    </Link>
                    <p className="truncate text-xs text-muted">{m.designation ?? m.email}</p>
                  </div>
                  {company.managerId === m.id && <Badge tone="indigo">Company manager</Badge>}
                  <RoleBadge role={m.role} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Users className="size-5" />} title="No team members assigned" />
          )}
        </Card>
      )}

      {tab === "integrations" && (
        <Card>
          <CardHeader title="Connected accounts" description="Google, Meta and other marketing platform connections for this company" action={user.role === "SUPER_ADMIN" && <LinkButton size="sm" href={`/settings/integrations?companyId=${id}`}>Connect account</LinkButton>} />
          {company.integrations.length ? (
            <ul className="divide-y divide-line">
              {company.integrations.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <Plug className="size-4 text-slate-400" />
                  <span className="flex-1 font-medium">{providerByKey(i.provider)?.name ?? i.provider}</span>
                  <span className="text-xs text-muted">Last sync {fmtDateTime(i.lastSyncedAt)}</span>
                  <StatusBadge status={i.status} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Plug className="size-5" />} title="No accounts connected" description="Connect GA4, Search Console, Business Profile, Meta and Ads accounts. Live data appears once connected; until then modules accept manual entries labelled as such." />
          )}
        </Card>
      )}
    </>
  );
}
