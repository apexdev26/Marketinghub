import Link from "next/link";
import { Sparkles } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { aeoDashboard } from "@/lib/aeo/report";
import { questionIdeas } from "@/lib/aeo/prompts";
import { ENGINES, PLATFORMS } from "@/lib/aeo/engines";
import { pickCompany } from "@/lib/competitors/pages";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { MultiLine, ParamSelect } from "@/components/google/controls";
import { StackedBars } from "@/components/charts";
import { fmtPct } from "@/components/google/metric";
import { AddIdea, AddQuestions, BrandTerms, CheckNow } from "@/components/aeo/forms";
import { fmtDate } from "@/lib/utils";

export const metadata = { title: "AEO Visibility" };

const pct = (v: number | null) => (v == null ? "—" : fmtPct(v, 0));

function Cell({ r }: { r: { answered: boolean; brandMentioned: boolean; cited: boolean; source: string } | null }) {
  if (!r) return <span className="text-slate-300">·</span>;
  if (!r.answered) return <span className="text-[11px] text-muted" title="The engine showed no answer for this question">no answer</span>;
  return (
    <span className="inline-flex gap-1" title={r.source === "MANUAL" ? "Manual entry" : "Checked via API"}>
      {r.brandMentioned ? <Badge tone="green">mentioned</Badge> : <Badge tone="red">absent</Badge>}
      {r.cited && <Badge tone="indigo">cited</Badge>}
    </span>
  );
}

export default async function AeoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const { companies, companyId, manager } = await pickCompany(user, sp.companyId);
  if (!companyId) return <EmptyState icon={<Sparkles className="size-5" />} title="No companies yet" />;
  const [d, ideas, company] = await Promise.all([aeoDashboard(user, companyId, { days: Number(sp.days) || 90, topic: sp.topic }), questionIdeas(user, companyId), db.company.findUnique({ where: { id: companyId }, select: { brandTerms: true, name: true } })]);
  const engines = PLATFORMS.map((p) => ({ key: p, label: ENGINES[p].label, manual: ENGINES[p].via === "manual" }));
  const topics = [...new Set(d.prompts.map((p) => p.topic).filter((t): t is string => !!t))];
  const shown = PLATFORMS.filter((p) => d.byPlatform.find((b) => b.platform === p)!.questions > 0 || d.engines.ready.includes(p));

  return (
    <>
      <PageHeader
        title="AEO Visibility"
        description="How often AI answer engines mention and cite this business for the questions customers ask. Mentions are detected by exact matching in the stored answers — nothing is estimated."
        actions={
          <>
            <ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />
            {topics.length > 0 && <ParamSelect name="topic" value={sp.topic ?? ""} label="Topic" options={[{ value: "", label: "All topics" }, ...topics.map((t) => ({ value: t, label: t }))]} />}
            <LinkButton size="sm" variant="secondary" href={`/ai?companyId=${companyId}&task=aeo_questions`}><Sparkles className="size-3.5" /> Suggest questions</LinkButton>
            <AddQuestions companyId={companyId} engines={engines} topics={topics} />
          </>
        }
      />
      {!d.engines.ready.length && (
        <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
          No answer engine is connected yet, so checks are manual. {user.role === "SUPER_ADMIN" ? <>Add OpenAI, Anthropic, Gemini or Perplexity keys (and DataForSEO for Google AI Overviews / AI Mode) in <Link className="font-medium underline" href="/settings/integrations">Integrations</Link>.</> : "A Super Admin can connect them in Integrations."}
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["Questions tracked", `${d.totals.active} active / ${d.totals.questions}`], ["Answers analysed", String(d.totals.answers)], ["Brand mentioned", pct(d.totals.mentionRate)], ["Brand cited as a source", pct(d.totals.citationRate)]].map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-white p-4 shadow-card">
            <p className="text-xs font-medium text-muted">{l}</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight">{v}</p>
            {l !== "Questions tracked" && <p className="mt-0.5 text-[11px] text-slate-400">latest answer per question & engine</p>}
          </div>
        ))}
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="By answer engine" description="Rates over answers given; “no answer” (e.g. no AI Overview shown) counted separately" />
          <Table>
            <thead><tr><Th>Engine</Th><Th className="text-right">Questions</Th><Th className="text-right">Answered</Th><Th className="text-right">Mentioned</Th><Th className="text-right">Cited</Th><Th>How it's checked</Th></tr></thead>
            <tbody>
              {d.byPlatform.map((b) => (
                <tr key={b.platform}>
                  <Td className="font-medium">{b.label}</Td>
                  <Td className="text-right tabular-nums">{b.questions}</Td>
                  <Td className="text-right tabular-nums">{b.answered}</Td>
                  <Td className="text-right tabular-nums">{pct(b.mentionRate)}</Td>
                  <Td className="text-right tabular-nums">{pct(b.citationRate)}</Td>
                  <Td className="text-xs text-muted">{ENGINES[b.platform].note}{b.via !== "manual" && !d.engines.ready.includes(b.platform) && <Badge className="ml-1">not connected</Badge>}{b.manual > 0 && <> · {b.manual} manual</>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Share of voice" description="Answers mentioning each brand (latest answers)" />
          <div className="p-3"><StackedBars data={d.shareOfVoice.map((s) => ({ name: s.name, mentions: s.mentions }))} keys={[{ key: "mentions", label: "Answers mentioning", color: "#6366f1" }]} height={Math.max(160, d.shareOfVoice.length * 36 + 60)} /></div>
          <ul className="border-t border-line px-5 py-3 text-xs text-muted">{d.shareOfVoice.map((s) => <li key={s.name} className="flex justify-between py-0.5"><span>{s.name}</span><span className="tabular-nums">{s.mentions} mentioned · {s.citations} cited{s.share != null && ` · ${pct(s.share)} of mentions`}</span></li>)}</ul>
        </Card>
      </div>

      {d.trend.length > 1 && (
        <Card className="mb-6">
          <CardHeader title="Visibility over time" description="Weekly share of answers mentioning / citing the brand" />
          <div className="p-4"><MultiLine data={d.trend.map((t) => ({ date: t.week.slice(5), mentioned: t.mentionRate == null ? null : Math.round(t.mentionRate * 100), cited: t.citationRate == null ? null : Math.round(t.citationRate * 100) }))} lines={[{ key: "mentioned", label: "Mentioned %", color: "#6366f1" }, { key: "cited", label: "Cited %", color: "#10b981" }]} /></div>
        </Card>
      )}

      <Card className="mb-6">
        <CardHeader title="Questions" description="Latest result per engine. Open a question for the full answers and citations." />
        {d.prompts.length ? (
          <Table>
            <thead><tr><Th>Question</Th>{shown.map((p) => <Th key={p}>{ENGINES[p].label}</Th>)}<Th /></tr></thead>
            <tbody>
              {d.prompts.map((p) => (
                <tr key={p.id} className={p.isActive ? "" : "opacity-60"}>
                  <Td className="min-w-[220px] max-w-[320px]">
                    <Link href={`/aeo/${p.id}`} className="font-medium hover:text-brand-600">{p.prompt}</Link>
                    <span className="block text-[11px] text-muted">{p.topic ?? "no topic"} · {p.lastCheckedAt ? `checked ${fmtDate(p.lastCheckedAt)}` : "not checked yet"}{!p.isActive && " · paused"}</span>
                  </Td>
                  {shown.map((pl) => <Td key={pl}><Cell r={p.latest[pl]} /></Td>)}
                  <Td className="text-right">{manager && d.engines.ready.length > 0 && <CheckNow promptId={p.id} />}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={<Sparkles className="size-5" />} title="No questions tracked yet" description="Add the questions customers ask AI assistants, or take them from Search Console below." />
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Topic authority" description="Visibility per topic (latest answers)" />
          <Table className="[&_table]:min-w-0">
            <thead><tr><Th>Topic</Th><Th className="text-right">Questions</Th><Th className="text-right">Mentioned</Th><Th className="text-right">Cited</Th></tr></thead>
            <tbody>{d.topics.map((t) => <tr key={t.topic}><Td>{t.topic}</Td><Td className="text-right tabular-nums">{t.questions}</Td><Td className="text-right tabular-nums">{pct(t.mentionRate)}</Td><Td className="text-right tabular-nums">{pct(t.citationRate)}</Td></tr>)}</tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Citation sources" description="Sites the engines cite in their answers — earn mentions on the third-party ones" />
          <Table className="[&_table]:min-w-0">
            <thead><tr><Th>Domain</Th><Th>Whose</Th><Th className="text-right">Answers</Th></tr></thead>
            <tbody>{d.sources.length ? d.sources.map((s) => <tr key={s.domain}><Td>{s.domain}</Td><Td>{s.owner === "you" ? <Badge tone="indigo">you</Badge> : s.owner === "other" ? <span className="text-xs text-muted">third party</span> : <Badge tone="amber">{s.owner}</Badge>}</Td><Td className="text-right tabular-nums">{s.answers}</Td></tr>) : <tr><Td colSpan={3} className="text-sm text-muted">No citations recorded yet</Td></tr>}</tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Question research" description={ideas.connected ? `Question-shaped Search Console queries (${ideas.period}) not yet tracked` : "Connect Search Console to see the questions people already search"} />
          {ideas.questions.length ? (
            <ul className="divide-y divide-line">{ideas.questions.slice(0, 15).map((q) => <li key={q.query} className="flex items-center gap-3 px-5 py-2 text-sm"><span className="flex-1">{q.query}</span><span className="text-xs text-muted tabular-nums">{q.impressions.toLocaleString()} impr.</span><AddIdea companyId={companyId} question={q.query} /></li>)}</ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">{ideas.connected ? "No new question queries." : "No Search Console data."} You can also <Link className="text-brand-600 underline" href={`/ai?companyId=${companyId}&task=aeo_questions`}>generate questions with the AEO assistant</Link>.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Brand detection" description={`Detected in answers: “${company?.name}”, its website domains${company?.brandTerms.length ? ", and the terms below" : ""}. Competitors are detected by name, domain and their brand terms.`} />
          <div className="p-5">{manager ? <BrandTerms companyId={companyId} terms={company?.brandTerms ?? []} /> : <p className="text-sm text-muted">{company?.brandTerms.join(", ") || "No extra terms."}</p>}</div>
        </Card>
      </div>
    </>
  );
}
