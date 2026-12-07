import Link from "next/link";
import { AvatarStack, Progress, StatusBadge, Table, Td, Th } from "@/components/ui";
import { cn, fmtDate, isOverdue } from "@/lib/utils";

type P = {
  id: string;
  name: string;
  status: string;
  deadline: Date | null;
  company: { id: string; name: string };
  website: { url: string } | null;
  assignments: { user: { id: string; fullName: string; avatarUrl: string | null } }[];
  _count: { tasks: number };
  completedTasks: number;
};

export function ProjectsTable({ items, showCompany = true }: { items: P[]; showCompany?: boolean }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Project</Th>
          {showCompany && <Th>Company</Th>}
          <Th>Status</Th>
          <Th>Team</Th>
          <Th>Progress</Th>
          <Th>Deadline</Th>
        </tr>
      </thead>
      <tbody>
        {items.map((p) => {
          const pct = p._count.tasks ? Math.round((p.completedTasks / p._count.tasks) * 100) : 0;
          const late = isOverdue(p.deadline, p.status === "COMPLETED" ? "COMPLETED" : undefined) && p.status !== "CANCELLED";
          return (
            <tr key={p.id} className="hover:bg-slate-50/70">
              <Td>
                <Link href={`/projects/${p.id}`} className="font-medium hover:text-brand-600">
                  {p.name}
                </Link>
                {p.website && <p className="truncate text-xs text-muted">{p.website.url.replace(/^https?:\/\//, "")}</p>}
              </Td>
              {showCompany && (
                <Td>
                  <Link href={`/companies/${p.company.id}`} className="text-sm hover:text-brand-600">
                    {p.company.name}
                  </Link>
                </Td>
              )}
              <Td>
                <StatusBadge status={p.status} />
              </Td>
              <Td>{p.assignments.length ? <AvatarStack users={p.assignments.map((a) => a.user)} /> : <span className="text-xs text-muted">—</span>}</Td>
              <Td className="w-40">
                <Progress value={pct} />
                <span className="text-[11px] text-muted">
                  {p.completedTasks}/{p._count.tasks} tasks
                </span>
              </Td>
              <Td className={cn("whitespace-nowrap text-xs", late ? "font-medium text-rose-600" : "text-slate-600")}>{fmtDate(p.deadline)}</Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
