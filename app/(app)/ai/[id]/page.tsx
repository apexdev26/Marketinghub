import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { getScope, projectWhere } from "@/lib/auth/scope";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { reviewersFor } from "@/lib/ai/assistant";
import { finalText, getGeneration } from "@/lib/ai/assistant";
import { listItems, splitVariants } from "@/lib/ai/text";
import { taskByKey } from "@/lib/ai/tasks";
import { Badge, Card, CardHeader, PageHeader, StatusBadge } from "@/components/ui";
import { fmtDateTime } from "@/lib/utils";
import { ApplyPanel, DraftText, Workflow, type GenPerms } from "./generation-client";

export const metadata = { title: "AI draft" };

export default async function GenerationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  let g: Awaited<ReturnType<typeof getGeneration>>;
  try {
    g = await getGeneration(user, id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const scope = await getScope(user);
  const manager = scope.role !== "MEMBER";
  const author = g.createdById === user.id;
  const def = taskByKey(g.kind);
  const editable = ["DRAFT", "REJECTED"].includes(g.status) && (author || manager);
  const perms: GenPerms = {
    canEdit: editable,
    canSubmit: editable,
    canWithdraw: g.status === "PENDING_APPROVAL" && (author || manager),
    // Company-less drafts (summaries of reports spanning several companies) are reviewed by Super Admins only.
    canReview: g.status === "PENDING_APPROVAL" && (g.companyId ? manager : user.role === "SUPER_ADMIN"),
    // Four-eyes: whoever wrote or last rewrote the text can't approve it while another reviewer exists.
    selfBlocked: (author || g.editedById === user.id) && user.role !== "SUPER_ADMIN" && (await reviewersFor(g.companyId)).some((r) => !!r && r !== user.id),
    canDelete: !g.appliedAt && (author || manager),
  };
  const text = finalText(g);
  const usage = (g.usage ?? {}) as { input?: number; output?: number; truncated?: boolean };
  const cid = g.companyId;
  const [pages, accounts, websites, projects] = cid
    ? await Promise.all([
        db.seoPage.findMany({ where: { companyId: cid }, select: { id: true, url: true }, take: 300, orderBy: { url: "asc" } }),
        db.socialAccount.findMany({ where: { companyId: cid, isActive: true }, select: { id: true, name: true, platform: true } }),
        db.website.findMany({ where: { companyId: cid, isActive: true }, select: { id: true, name: true } }),
        db.project.findMany({ where: { AND: [projectWhere(scope), { companyId: cid }] }, select: { id: true, name: true } }),
      ])
    : [[], [], [], []];

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "AI Assistant", href: `/ai?companyId=${g.companyId}` }, { label: g.company?.name ?? "Several companies" }]}
        title={g.title ?? def?.label ?? g.kind}
        description={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={g.status} /> {def?.label} · {g.provider} · {g.model} · by {g.createdBy.fullName} · {fmtDateTime(g.createdAt)}{g.appliedTo && <Badge tone="green">used → {g.appliedTo.split(":")[0]}</Badge>}</span>}
        actions={<Workflow id={g.id} perms={perms} submittedAt={g.submittedAt?.toISOString() ?? null} />}
      />
      {g.status === "REJECTED" && g.reviewNote && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"><b>Changes requested{g.approver ? ` by ${g.approver.fullName}` : ""}:</b> {g.reviewNote}</p>}
      {g.status === "APPROVED" && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Approved{g.approver ? ` by ${g.approver.fullName}` : ""}{g.approvedAt ? ` on ${fmtDateTime(g.approvedAt)}` : ""}{g.reviewNote ? ` — ${g.reviewNote}` : ""}.</p>}
      {usage.truncated && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">The provider stopped at its length limit — the end of this draft may be cut off.</p>}
      <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">AI-generated draft. Check facts against the data below before approving — the assistant was told to use only that data and to mark unknown facts as [to confirm].</p>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title={editable ? "Draft (editable)" : "Draft"} description={g.editedOutput ? "Edited by the team after generation" : undefined} />
          <DraftText id={g.id} text={text} editable={editable} />
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Use this draft" />
            <ApplyPanel
              id={g.id}
              applies={def?.applies ?? []}
              items={listItems(text)}
              variants={splitVariants(text)}
              pages={pages.map((p) => ({ id: p.id, label: p.url }))}
              defaultPageId={g.refType === "seoPage" ? g.refId : null}
              accounts={accounts.map((a) => ({ id: a.id, label: `${a.name} (${a.platform.toLowerCase()})` }))}
              websites={websites.map((w) => ({ id: w.id, label: w.name }))}
              projects={projects.map((p) => ({ id: p.id, label: p.name }))}
              needsProject={!manager}
              approved={g.status === "APPROVED"}
            />
          </Card>
          <Card>
            <CardHeader title="Request" />
            <dl className="space-y-1 px-5 py-4 text-sm">
              {Object.entries((g.input ?? {}) as Record<string, string>).map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-28 shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words">{String(v).slice(0, 300)}</dd></div>)}
              <div className="flex gap-2"><dt className="w-28 shrink-0 text-muted">tokens</dt><dd>{usage.input ?? "—"} in · {usage.output ?? "—"} out</dd></div>
            </dl>
          </Card>
        </div>
        <Card className="xl:col-span-3">
          <details>
            <summary className="cursor-pointer px-5 py-4 text-sm font-semibold">Data given to the AI <span className="font-normal text-muted">— everything the draft may rely on</span></summary>
            <pre className="max-h-[480px] overflow-auto border-t border-line bg-slate-50 px-5 py-4 text-[11px] leading-snug text-slate-700">{JSON.stringify(g.context, null, 2)}</pre>
          </details>
        </Card>
      </div>
    </>
  );
}
