import { FolderKanban } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getActiveCompanyId } from "@/lib/context";
import { listProjects } from "@/lib/services/projects";
import { pageParams } from "@/lib/api";
import { Card, EmptyState, PageHeader, Pagination } from "@/components/ui";
import { FilterBar, FilterSelect } from "@/components/filter-bar";
import { ProjectFormButton } from "@/components/forms/project-form";
import { ProjectsTable } from "@/components/projects-table";
import { PROJECT_STATUSES } from "@/lib/validation";
import { humanize, qs } from "@/lib/utils";

export const metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const { page, pageSize, skip, take } = pageParams(sp);
  const { items, total } = await listProjects(user, { q: sp.q, status: sp.status, companyId, skip, take });
  return (
    <>
      <PageHeader
        title="Projects"
        description={user.role === "MEMBER" ? "Projects you are assigned to." : "Marketing projects across your companies."}
        actions={user.role !== "MEMBER" && <ProjectFormButton label="New project" initial={{ companyId }} />}
      />
      <Card>
        <FilterBar searchPlaceholder="Search projects…">
          <FilterSelect name="status" value={sp.status} placeholder="Any status" options={PROJECT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
        </FilterBar>
        {items.length ? (
          <>
            <ProjectsTable items={items} />
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/projects${qs(sp, { page: p })}`} />
          </>
        ) : (
          <EmptyState icon={<FolderKanban className="size-5" />} title="No projects found" />
        )}
      </Card>
    </>
  );
}
