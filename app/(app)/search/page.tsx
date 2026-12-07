import Link from "next/link";
import { Building2, FolderKanban, ListTodo, Search, Users } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { listTasks } from "@/lib/services/tasks";
import { listProjects } from "@/lib/services/projects";
import { listCompanies } from "@/lib/services/companies";
import { listUsers } from "@/lib/services/users";
import { Card, CardHeader, EmptyState, PageHeader, StatusBadge } from "@/components/ui";

export const metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const user = await requirePageUser();
  const term = q.trim();
  const [tasks, projects, companies, users] = term
    ? await Promise.all([listTasks(user, { q: term, take: 10, sort: "updated" }), listProjects(user, { q: term, take: 8 }), listCompanies(user, { q: term, take: 8 }), listUsers(user, { q: term, take: 8 })])
    : [null, null, null, null];
  const nothing = term && !tasks?.total && !projects?.total && !companies?.total && !users?.total;

  return (
    <>
      <PageHeader title="Search" description={term ? `Results for “${term}”` : "Search across tasks, projects, companies and people you can access."} />
      <form className="relative mb-6 max-w-xl md:hidden">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
        <input name="q" defaultValue={term} autoFocus placeholder="Search…" className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-sm" />
      </form>
      {nothing && (
        <Card>
          <EmptyState icon={<Search className="size-5" />} title="No results" description="Try a different keyword." />
        </Card>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        {!!tasks?.total && (
          <Card>
            <CardHeader title={`Tasks (${tasks.total})`} action={<Link href={`/tasks?q=${encodeURIComponent(term)}`} className="text-xs font-medium text-brand-600">See all</Link>} />
            <ul className="divide-y divide-line">
              {tasks.items.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-5 py-2.5">
                  <ListTodo className="size-4 text-slate-400" />
                  <Link href={`/tasks/${t.id}`} className="flex-1 truncate text-sm font-medium hover:text-brand-600">
                    {t.title}
                  </Link>
                  <StatusBadge status={t.status} />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!!projects?.total && (
          <Card>
            <CardHeader title={`Projects (${projects.total})`} />
            <ul className="divide-y divide-line">
              {projects.items.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-2.5">
                  <FolderKanban className="size-4 text-slate-400" />
                  <Link href={`/projects/${p.id}`} className="flex-1 truncate text-sm font-medium hover:text-brand-600">
                    {p.name}
                  </Link>
                  <span className="text-xs text-muted">{p.company.name}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!!companies?.total && (
          <Card>
            <CardHeader title={`Companies (${companies.total})`} />
            <ul className="divide-y divide-line">
              {companies.items.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-5 py-2.5">
                  <Building2 className="size-4 text-slate-400" />
                  <Link href={`/companies/${c.id}`} className="flex-1 truncate text-sm font-medium hover:text-brand-600">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!!users?.total && (
          <Card>
            <CardHeader title={`People (${users.total})`} />
            <ul className="divide-y divide-line">
              {users.items.map((u) => (
                <li key={u.id} className="flex items-center gap-3 px-5 py-2.5">
                  <Users className="size-4 text-slate-400" />
                  <Link href={`/users/${u.id}`} className="flex-1 truncate text-sm font-medium hover:text-brand-600">
                    {u.fullName}
                  </Link>
                  <span className="text-xs text-muted">{u.designation}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
