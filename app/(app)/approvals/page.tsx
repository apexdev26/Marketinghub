import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardCheck, Paperclip } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getActiveCompanyId } from "@/lib/context";
import { listTasks } from "@/lib/services/tasks";
import { listPosts } from "@/lib/social/posts";
import { listGenerations } from "@/lib/ai/assistant";
import { Avatar, Card, CardHeader, EmptyState, LinkButton, PageHeader, PriorityBadge } from "@/components/ui";
import { fmtDate, fmtDateTime, timeAgo } from "@/lib/utils";
import { QuickReview } from "./quick-review";

export const metadata = { title: "Approvals" };

export default async function ApprovalsPage() {
  const user = await requirePageUser();
  if (!can(user.role, "task.approve")) redirect("/tasks");
  const companyId = await getActiveCompanyId(user);
  const { items } = await listTasks(user, { view: "review", companyId, sort: "updated", take: 100 });
  const posts = await listPosts(user, { companyId, status: "PENDING_APPROVAL", take: 100 });
  const ai = await listGenerations(user, { companyId, status: "PENDING_APPROVAL", take: 100 });
  return (
    <>
      {ai.items.length > 0 && (
        <Card className="mb-6">
          <CardHeader title={`AI drafts awaiting approval (${ai.total})`} description="AI output is used or published only after a manager approves it." />
          <ul className="divide-y divide-line">
            {ai.items.map((g) => (
              <li key={g.id} className="flex flex-col gap-2 px-5 py-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/ai/${g.id}`} className="font-medium hover:text-brand-600">{g.title ?? g.kind}</Link>
                  <p className="mt-0.5 text-xs text-muted">{g.company?.name ?? "Several companies"} · {g.provider} {g.model} · by {g.createdBy.fullName}</p>
                </div>
                <LinkButton href={`/ai/${g.id}`} size="sm" variant="secondary">Review</LinkButton>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {posts.items.length > 0 && (
        <Card className="mb-6">
          <CardHeader title={`Social posts awaiting approval (${posts.total})`} description="Approve to schedule or publish; request changes to send it back to the author." />
          <ul className="divide-y divide-line">
            {posts.items.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 px-5 py-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/social/posts/${p.id}`} className="font-medium hover:text-brand-600">{p.title ?? p.caption?.slice(0, 80) ?? "Untitled post"}</Link>
                  <p className="mt-0.5 text-xs text-muted">
                    {p.company.name} · {p.account.name as string} · submitted {p.submittedAt ? timeAgo(p.submittedAt) : "—"} · {p.scheduledAt ? `planned ${fmtDateTime(p.scheduledAt)}` : "no time set"}
                  </p>
                </div>
                {p.createdBy && (
                  <span className="flex items-center gap-1.5 text-sm">
                    <Avatar name={p.createdBy.fullName} src={p.createdBy.avatarUrl} size={22} /> {p.createdBy.fullName}
                  </span>
                )}
                <LinkButton href={`/social/posts/${p.id}`} size="sm" variant="secondary">Review</LinkButton>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <PageHeader title="Approval queue" description="Review submitted work. Approving completes the task; requesting a revision sends it back with your notes." />
      <Card>
        {items.length === 0 ? (
          <EmptyState icon={<ClipboardCheck className="size-5" />} title="Nothing to review" description="When team members submit work, it shows up here." action={<LinkButton variant="secondary" href="/tasks">Go to tasks</LinkButton>} />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((t) => (
              <li key={t.id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/tasks/${t.id}`} className="font-medium hover:text-brand-600">
                    {t.title}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                    <span>
                      {t.company.name}
                      {t.project && ` · ${t.project.name}`}
                    </span>
                    <span>· submitted {t.submittedAt ? timeAgo(t.submittedAt) : "—"}</span>
                    <span>· due {fmtDate(t.dueDate)}</span>
                    {t._count.attachments > 0 && (
                      <span className="flex items-center gap-0.5">
                        · <Paperclip className="size-3" /> {t._count.attachments} file(s)
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <PriorityBadge priority={t.priority} />
                  {t.assignee && (
                    <span className="flex items-center gap-1.5 text-sm">
                      <Avatar name={t.assignee.fullName} src={t.assignee.avatarUrl} size={22} /> {t.assignee.fullName}
                    </span>
                  )}
                  <QuickReview taskId={t.id} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
