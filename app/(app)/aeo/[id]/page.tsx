import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Sparkles } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { ApiError } from "@/lib/errors";
import { promptDetail } from "@/lib/aeo/report";
import { ENGINES, PLATFORMS, readyEngines } from "@/lib/aeo/engines";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { CheckNow, ManualResult, PromptActive } from "@/components/aeo/forms";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "AEO question" };

export default async function AeoPromptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await requirePageUser();
  let d: Awaited<ReturnType<typeof promptDetail>>;
  try {
    d = await promptDetail(user, id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const p = d.prompt;
  const manager = (await getScope(user)).role !== "MEMBER";
  const ready = await readyEngines();
  const name = new Map(d.competitors.map((c) => [c.id, c.name]));
  const engine = PLATFORMS.includes(sp.engine as never) ? sp.engine : undefined;
  const results = p.results.filter((r) => !engine || r.platform === engine);
  const engines = PLATFORMS.map((x) => ({ key: x, label: ENGINES[x].label, manual: ENGINES[x].via === "manual" }));

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "AEO Visibility", href: `/aeo?companyId=${p.companyId}` }, { label: p.company.name }]}
        title={p.prompt}
        description={`${p.prompt.length > 50 ? `“${p.prompt}” · ` : ""}${p.topic ?? "No topic"} · ${p.platforms.length ? p.platforms.map((x) => ENGINES[x].label).join(", ") : "all configured engines"}${p.isActive ? "" : " · paused"}`}
        actions={
          <>
            {manager && ready.length > 0 && <CheckNow promptId={p.id} />}
            <ManualResult promptId={p.id} engines={engines} />
            <LinkButton size="sm" variant="secondary" href={`/ai?companyId=${p.companyId}&task=aeo_answer_content&promptId=${p.id}`}><Sparkles className="size-3.5" /> Content recommendations</LinkButton>
            <LinkButton size="sm" variant="secondary" href={`/tasks?new=1&companyId=${p.companyId}&category=AEO&title=${encodeURIComponent(`AEO: ${p.prompt.slice(0, 150)}`)}`}>Create AEO task</LinkButton>
            <PromptActive id={p.id} active={p.isActive} />
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <LinkButton size="sm" variant={!engine ? "primary" : "secondary"} href={`/aeo/${p.id}`}>All engines</LinkButton>
        {PLATFORMS.filter((x) => p.results.some((r) => r.platform === x)).map((x) => <LinkButton key={x} size="sm" variant={engine === x ? "primary" : "secondary"} href={`/aeo/${p.id}?engine=${x}`}>{ENGINES[x].label}</LinkButton>)}
      </div>
      {results.length ? (
        <div className="space-y-4">
          {results.map((r) => {
            const cites = ((r.citations ?? []) as { url: string; title: string | null }[]).slice(0, 20);
            return (
              <Card key={r.id}>
                <CardHeader
                  title={<span className="flex flex-wrap items-center gap-2">{ENGINES[r.platform].label} {r.error ? <Badge tone="red">check failed</Badge> : !r.answered ? <Badge>no answer shown</Badge> : r.brandMentioned ? <Badge tone="green">mentioned ×{r.brandMentions}</Badge> : <Badge tone="red">not mentioned</Badge>}{r.cited && <Badge tone="indigo">cited</Badge>}{r.source === "MANUAL" && <Badge tone="blue">manual entry</Badge>}</span>}
                  description={`${fmtDateTime(r.checkedAt)} · ${r.provider ?? ""}${r.model ? ` · ${r.model}` : ""}`}
                />
                <div className="space-y-3 px-5 py-4 text-sm">
                  {r.error && <p className="text-rose-700">{r.error}</p>}
                  {r.competitorsMentioned.length > 0 && <p className="text-xs">Competitors mentioned: {r.competitorsMentioned.map((c) => <Badge key={c} tone="amber" className="mr-1">{name.get(c) ?? "removed competitor"}</Badge>)}</p>}
                  {r.answer ? (
                    <details>
                      <summary className="cursor-pointer text-slate-700">{r.answerExcerpt ?? r.answer.slice(0, 300)}</summary>
                      <div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-[13px] leading-relaxed text-slate-700">{r.answer}</div>
                    </details>
                  ) : !r.error && r.answered ? <p className="text-xs text-muted">Recorded without the answer text.</p> : null}
                  {cites.length > 0 && (
                    <div>
                      <p className="mb-1 text-xs font-medium text-slate-600">Cited sources</p>
                      <ul className="space-y-0.5 text-xs">{cites.map((c) => <li key={c.url}><a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-brand-700 hover:underline">{c.title ?? c.url} <ExternalLink className="size-3" /></a></li>)}</ul>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card><EmptyState title="No results yet" description={ready.length ? "Run a check, or record what you saw in an engine's app." : "Record what you see in each engine's app, or connect the engines in Integrations."} /></Card>
      )}
      <p className="mt-4 text-xs text-muted">API checks ask each vendor's official API with web search enabled; answers can differ from the consumer apps and change between runs. <Link href={`/aeo?companyId=${p.companyId}`} className="text-brand-600 underline">Back to the dashboard</Link></p>
    </>
  );
}
