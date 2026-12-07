import { Activity, Download } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { listActivity } from "@/lib/services/activity";
import { getActiveCompanyId } from "@/lib/context";
import { pageParams } from "@/lib/api";
import { Card, EmptyState, PageHeader, Pagination, Table, Td, Th, buttonClass } from "@/components/ui";
import { FilterBar, FilterSelect } from "@/components/filter-bar";
import { fmtDateTime, parseDay, qs } from "@/lib/utils";

export const metadata = { title: "Activity log" };

function Json({ v }: { v: unknown }) {
  if (v == null) return <span className="text-muted">—</span>;
  const s = JSON.stringify(v);
  if (s === "{}" || s === "[]") return <span className="text-muted">—</span>;
  return (
    <code className="line-clamp-3 block max-w-[260px] break-all rounded bg-slate-50 px-1.5 py-1 text-[11px] text-slate-600" title={JSON.stringify(v, null, 2)}>
      {s}
    </code>
  );
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = sp.companyId ?? (await getActiveCompanyId(user));
  const { page, pageSize, skip, take } = pageParams(sp, 25);
  const f = { q: sp.q, companyId, entityType: sp.entityType, from: parseDay(sp.from), to: parseDay(sp.to, true) };
  const { items, total } = await listActivity(user, { ...f, skip, take });
  const exportQs = qs({ ...sp, companyId }, { page: null });
  return (
    <>
      <PageHeader
        title="Activity log"
        description={user.role === "SUPER_ADMIN" ? "Every change made in the platform." : user.role === "MANAGER" ? "Changes in your companies." : "Your own actions."}
        actions={
          <a className={buttonClass("secondary")} href={`/api/v1/activity${exportQs}${exportQs ? "&" : "?"}format=xlsx`}>
            <Download className="size-4" /> Export
          </a>
        }
      />
      <Card>
        <FilterBar searchPlaceholder="Search actions…">
          <FilterSelect name="entityType" value={sp.entityType} placeholder="All records" options={["Task", "Project", "Company", "Website", "User", "Integration"].map((v) => ({ value: v, label: v }))} />
          <input type="date" name="from" defaultValue={sp.from} aria-label="From" className="h-9 rounded-lg border border-line bg-white px-2 text-sm shadow-sm" />
          <input type="date" name="to" defaultValue={sp.to} aria-label="To" className="h-9 rounded-lg border border-line bg-white px-2 text-sm shadow-sm" />
          <button className={buttonClass("secondary")}>Apply</button>
        </FilterBar>
        {items.length ? (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date & time</Th>
                  <Th>User</Th>
                  <Th>Action</Th>
                  <Th>Company / Project</Th>
                  <Th>Previous value</Th>
                  <Th>Updated value</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.id} className="align-top">
                    <Td className="whitespace-nowrap text-xs text-slate-600">{fmtDateTime(a.createdAt)}</Td>
                    <Td className="whitespace-nowrap text-sm font-medium">{a.user?.fullName ?? "System"}</Td>
                    <Td className="max-w-[280px]">
                      <p className="text-sm">{a.summary ?? a.action}</p>
                      <p className="text-[11px] text-muted">{a.action}</p>
                    </Td>
                    <Td className="text-xs text-slate-600">
                      {a.company?.name ?? "—"}
                      {a.project && <span className="block text-muted">{a.project.name}</span>}
                    </Td>
                    <Td>
                      <Json v={a.before} />
                    </Td>
                    <Td>
                      <Json v={a.after} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/activity${qs(sp, { page: p })}`} />
          </>
        ) : (
          <EmptyState icon={<Activity className="size-5" />} title="No activity found" />
        )}
      </Card>
    </>
  );
}
