import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { getReport } from "@/lib/reports/generate";
import type { ReportData, SectionData } from "@/lib/reports/catalogue";
import { changeIsGood, fmtChange, fmtValue } from "@/lib/reports/format";
import { readyProviders, WRITERS } from "@/lib/ai/config";
import { Badge, Card, CardHeader, PageHeader, StatusBadge, Table, Td, Th } from "@/components/ui";
import { MultiLine } from "@/components/google/controls";
import { StackedBars } from "@/components/charts";
import { DeleteReport, SendReport, SheetsButton, SummaryButton } from "@/components/reports/forms";
import { sheetsConnection } from "@/lib/reports/sheets";
import { cn, fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Report" };

/** A chart is worth drawing with 2+ points and at least one non-zero value. */
const hasData = (c: SectionData["charts"][number]) => c.points.length > 1 && c.points.some((p) => c.keys.some((k) => Number(p[k.key] ?? 0) !== 0));

function Section({ s }: { s: SectionData }) {
  return (
    <Card className="mb-6 break-inside-avoid">
      <CardHeader title={s.title} description={`Source: ${s.source}`} />
      {!s.available || (!s.kpis.length && !s.tables.some((t) => t.rows.length)) ? (
        <p className="px-5 py-4 text-sm text-muted">{s.empty ?? "No data for this period."}</p>
      ) : (
        <div className="space-y-5 p-5">
          {s.empty && <p className="text-sm text-muted">{s.empty}</p>}
          {s.kpis.length > 0 && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {s.kpis.map((k) => {
                const ch = fmtChange(k);
                const good = changeIsGood(k);
                return (
                  <div key={k.label} className="rounded-lg border border-line p-3">
                    <p className="text-[11px] font-medium leading-tight text-muted">{k.label}</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{fmtValue(k.value, k.unit, k.currency)}</p>
                    <p className="text-[11px] text-slate-400">
                      {k.prev !== undefined && <>prev {fmtValue(k.prev, k.unit, k.currency)} </>}
                      {ch && <span className={cn("font-medium", good == null ? "text-slate-500" : good ? "text-emerald-600" : "text-rose-600")}>{ch}</span>}
                    </p>
                    {k.note && <p className="mt-0.5 text-[10px] text-amber-700">{k.note}</p>}
                  </div>
                );
              })}
            </div>
          )}
          {s.charts.filter(hasData).map((c) => (
            <div key={c.title}>
              <p className="mb-1 text-xs font-medium text-slate-600">{c.title}</p>
              {c.kind === "line" ? (
                <MultiLine data={c.points.map((p) => ({ ...p, date: String(p.x).slice(5) || String(p.x) }))} lines={c.keys.map((k, i) => ({ key: k.key, label: k.label, color: ["#6366f1", "#10b981", "#f59e0b"][i % 3], axis: i ? "right" : "left" }))} height={220} />
              ) : (
                <StackedBars layout="horizontal" data={c.points.map((p) => ({ ...p, name: String(p.x) }) as Record<string, string | number>)} keys={c.keys.map((k) => ({ key: k.key, label: k.label, color: "#6366f1" }))} height={220} />
              )}
            </div>
          ))}
          {s.tables.filter((t) => t.rows.length).map((t) => (
            <div key={t.title}>
              <p className="mb-1 text-xs font-medium text-slate-600">{t.title}{t.total && t.total > t.rows.length ? ` — showing ${t.rows.length} of ${t.total} (full list in Excel/CSV)` : ""}</p>
              <Table className="rounded-lg border border-line">
                <thead><tr>{t.columns.map((c) => <Th key={c.key}>{c.label}</Th>)}</tr></thead>
                <tbody>
                  {t.rows.map((r, i) => (
                    <tr key={i}>{t.columns.map((c) => <Td key={c.key} className={cn("max-w-[260px] truncate text-sm", typeof r[c.key] === "number" && "text-right tabular-nums")} title={typeof r[c.key] === "string" ? String(r[c.key]) : undefined}>{fmtValue(r[c.key] as string | number | null, c.unit)}</Td>)}</tr>
                  ))}
                </tbody>
              </Table>
              {t.note && <p className="mt-1 text-[11px] text-muted">{t.note}</p>}
            </div>
          ))}
          {s.notes.map((n) => <p key={n} className="text-xs text-muted">{n}</p>)}
        </div>
      )}
    </Card>
  );
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  let r: Awaited<ReturnType<typeof getReport>>;
  try {
    r = await getReport(user, id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const d = r.data as unknown as ReportData;
  const manager = (await getScope(user)).role !== "MEMBER";
  const [summary, providers] = await Promise.all([r.aiSummaryId ? db.aiGeneration.findUnique({ where: { id: r.aiSummaryId }, select: { id: true, status: true, output: true, editedOutput: true } }) : null, readyProviders()]);
  const writers = providers.filter((p) => WRITERS.includes(p.key));
  const sheets = r.companyId ? !!(await sheetsConnection(r.companyId)) : false;

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Reports", href: "/reports" }, { label: d.period.label }]}
        title={r.title}
        description={`${d.scope.label} · ${d.period.start} – ${d.period.end} vs ${d.period.prevStart} – ${d.period.prevEnd} · generated ${fmtDateTime(r.createdAt)} by ${r.createdBy?.fullName ?? "a schedule"}${r.schedule ? ` (schedule "${r.schedule.name}")` : ""}`}
        actions={
          <>
            {(["pdf", "xlsx", "csv"] as const).map((f) => (
              <a key={f} href={`/api/v1/reports/${r.id}?export=${f}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-xs font-medium hover:bg-slate-50"><Download className="size-3.5" /> {f === "xlsx" ? "Excel" : f.toUpperCase()}</a>
            ))}
            {manager && sheets && <SheetsButton reportId={r.id} />}
            {manager && <SendReport reportId={r.id} pendingSummary={!!summary && !r.aiSummary} defaultRecipients={r.recipients} />}
            <DeleteReport id={r.id} />
          </>
        }
      />
      {r.delivery === "SENT" && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Emailed to {r.recipients.join(", ")} on {fmtDateTime(r.sentAt)} ({r.formats.join(", ").toUpperCase()}).</p>}
      {r.delivery === "AWAITING_APPROVAL" && <p className="mb-4 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">Will be emailed to {r.recipients.join(", ")} as soon as a manager approves the AI summary{summary && <> — <Link className="font-medium underline" href={`/ai/${summary.id}`}>review it</Link></>}.</p>}
      {r.delivery === "FAILED" && <p className="mb-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-900">Email failed: {r.deliveryError}</p>}

      <Card className="mb-6">
        <CardHeader title="Executive summary" description="AI-drafted from this report's numbers only; used in exports and emails after a manager approves it." action={!summary && writers.length > 0 ? <SummaryButton reportId={r.id} providers={writers} /> : summary ? <Link href={`/ai/${summary.id}`} className="text-xs font-medium text-brand-700 hover:underline">Open the draft</Link> : undefined} />
        <div className="px-5 py-4 text-sm">
          {r.aiSummary ? (
            <p className="whitespace-pre-wrap leading-relaxed text-slate-800">{r.aiSummary}</p>
          ) : summary ? (
            <>
              <p className="mb-2 flex items-center gap-2 text-xs"><StatusBadge status={summary.status} /> <span className="text-muted">Draft — not included in exports until approved.</span></p>
              <p className="whitespace-pre-wrap text-slate-500">{summary.editedOutput ?? summary.output}</p>
            </>
          ) : (
            <p className="text-muted">{writers.length ? "No summary yet." : "Configure an AI provider in Integrations to draft executive summaries."}</p>
          )}
        </div>
      </Card>

      <nav className="mb-4 flex flex-wrap gap-1.5 text-xs">{d.sections.map((s) => <a key={s.key} href={`#${s.key}`} className="rounded-full border border-line bg-white px-2.5 py-1 hover:bg-slate-50">{s.title}{!s.available && <Badge className="ml-1">n/a</Badge>}</a>)}</nav>
      {d.sections.map((s) => <div id={s.key} key={s.key}><Section s={s} /></div>)}
      <p className="text-xs text-muted">Every number is from a connected API or a manual entry, as labelled per section; nothing is estimated by MarketingHub. Third-party traffic figures are provider estimates.</p>
    </>
  );
}
