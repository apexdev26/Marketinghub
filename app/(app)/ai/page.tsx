import Link from "next/link";
import { Bot } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { listGenerations } from "@/lib/ai/assistant";
import { readyProviders, WRITERS } from "@/lib/ai/config";
import { ASSISTANTS, FORM_TASKS } from "@/lib/ai/tasks";
import { pickCompany } from "@/lib/competitors/pages";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Tabs, Td, Th, StatusBadge } from "@/components/ui";
import { ParamSelect } from "@/components/google/controls";
import { AssistantForm } from "@/components/ai/assistant-form";
import { fmtDateTime, qs } from "@/lib/utils";

export const metadata = { title: "AI Assistant" };

export default async function AiPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const { companies, companyId } = await pickCompany(user, sp.companyId);
  if (!companyId) return <EmptyState icon={<Bot className="size-5" />} title="No companies yet" />;
  const status = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"].includes(sp.status ?? "") ? sp.status : undefined;
  const [providers, list, pages, websites, competitors, prompts, pending] = await Promise.all([
    readyProviders().then((p) => p.filter((x) => WRITERS.includes(x.key))),
    listGenerations(user, { companyId, status, mine: sp.mine === "1", take: 50 }),
    db.seoPage.findMany({ where: { companyId }, select: { id: true, url: true, title: true }, orderBy: { url: "asc" }, take: 300 }),
    db.website.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true } }),
    db.competitor.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true } }),
    db.aeoPrompt.findMany({ where: { companyId }, select: { id: true, prompt: true }, take: 200, orderBy: { createdAt: "desc" } }),
    db.aiGeneration.count({ where: { companyId, status: "PENDING_APPROVAL" } }),
  ]);
  const initialInputs = Object.fromEntries(Object.entries(sp).filter(([k, v]) => v && ["pageId", "url", "websiteId", "competitorId", "promptId", "reviewId", "topic", "keyword"].includes(k))) as Record<string, string>;
  const base = { companyId, status: sp.status, mine: sp.mine };

  return (
    <>
      <PageHeader
        title="AI Assistant"
        description="Drafts for SEO, AEO, content, competitor and reporting work — built only from your data in this workspace. Every output is reviewed and approved before it's published or implemented."
        actions={<ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />}
      />
      {!providers.length && (
        <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
          No AI provider is configured. {user.role === "SUPER_ADMIN" ? <>Add an Anthropic, OpenAI or Gemini API key in <Link className="font-medium underline" href="/settings/integrations">Integrations</Link>.</> : "Ask a Super Admin to add an API key."}
        </p>
      )}
      <Card className="mb-6">
        <CardHeader title="New draft" description="The assistant only sees the data listed on the draft page — you can check every claim against it." />
        <div className="p-5">
          <AssistantForm
            companyId={companyId}
            assistants={ASSISTANTS}
            tasks={FORM_TASKS().map(({ build: _b, ...t }) => t)}
            providers={providers}
            options={{ pages: pages.map((p) => ({ id: p.id, label: p.title ? `${p.title} — ${p.url}` : p.url })), websites: websites.map((w) => ({ id: w.id, label: w.name })), competitors: competitors.map((c) => ({ id: c.id, label: c.name })), prompts: prompts.map((p) => ({ id: p.id, label: p.prompt.slice(0, 90) })) }}
            initialTask={sp.task}
            initialInputs={initialInputs}
          />
        </div>
      </Card>

      <Tabs
        active={sp.mine === "1" ? "mine" : status ?? "all"}
        tabs={[
          { key: "all", label: "All drafts", href: `/ai${qs({ companyId }, {})}` },
          { key: "mine", label: "Mine", href: `/ai${qs({ companyId }, { mine: "1" })}` },
          { key: "PENDING_APPROVAL", label: "Awaiting approval", count: pending, href: `/ai${qs({ companyId }, { status: "PENDING_APPROVAL" })}` },
          { key: "APPROVED", label: "Approved", href: `/ai${qs({ companyId }, { status: "APPROVED" })}` },
          { key: "REJECTED", label: "Changes requested", href: `/ai${qs({ companyId }, { status: "REJECTED" })}` },
        ]}
      />
      <Card>
        {list.items.length ? (
          <Table>
            <thead>
              <tr><Th>Draft</Th><Th>Assistant</Th><Th>Status</Th><Th>By</Th><Th>Created</Th></tr>
            </thead>
            <tbody>
              {list.items.map((g) => (
                <tr key={g.id}>
                  <Td className="max-w-[360px]">
                    <Link href={`/ai/${g.id}`} className="block truncate font-medium hover:text-brand-600">{g.title ?? g.kind}</Link>
                    <span className="text-[11px] text-muted">{g.provider} · {g.model}{g.appliedTo && <> · <Badge tone="green">used</Badge></>}</span>
                  </Td>
                  <Td className="text-sm capitalize">{g.assistant}</Td>
                  <Td><StatusBadge status={g.status} /></Td>
                  <Td className="text-sm">{g.createdBy.fullName}</Td>
                  <Td className="whitespace-nowrap text-xs">{fmtDateTime(g.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={<Bot className="size-5" />} title="No drafts here yet" />
        )}
        {list.total > list.items.length && <p className="px-5 py-3 text-xs text-muted">Showing the latest {list.items.length} of {list.total}. <LinkButton size="sm" variant="secondary" href={`/ai${qs(base, { status: "PENDING_APPROVAL" })}`}>Awaiting approval</LinkButton></p>}
      </Card>
    </>
  );
}
