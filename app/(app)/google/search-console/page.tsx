import Link from "next/link";
import { Search } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getActiveCompanyId } from "@/lib/context";
import { gscReport, scopedGscAccounts } from "@/lib/google/reports";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, SourceBadge, Table, Td, Th } from "@/components/ui";
import { MultiLine, ParamSelect, RangePicker } from "@/components/google/controls";
import { Delta, MetricCard, SourceLabel, fmtInt, fmtPct } from "@/components/google/metric";
import { NewTaskButton } from "@/components/forms/task-form";
import { UrlInspector } from "./gsc-client";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Search Console" };

/* eslint-disable @typescript-eslint/no-explicit-any */
const short = (u: string) => u.replace(/^https?:\/\/[^/]+/, "") || "/";

export default async function SearchConsolePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const accounts = await scopedGscAccounts(user, companyId);
  const acc = accounts.find((a) => a.id === sp.accountId) ?? accounts[0];
  if (!acc) {
    return (
      <>
        <PageHeader title="Google Search Console" description="Search performance, indexing and opportunities." />
        <Card>
          <EmptyState icon={<Search className="size-5" />} title="No Search Console property linked" description="Connect the company's Google account and link its property — or add a manual source and import data by CSV." action={user.role !== "MEMBER" && <LinkButton href={`/settings/integrations/google${companyId ? `?companyId=${companyId}` : ""}`}>Set up Google</LinkButton>} />
        </Card>
      </>
    );
  }
  const r = await gscReport(user, acc.id, sp);
  const range = r.range;
  const canAssign = can(user.role, "task.assign");
  const t = r.totals;
  const p = r.prev ?? undefined;
  const op = r.opportunities;
  const taskBtn = (title: string, description: string, sourceId: string) => <NewTaskButton size="sm" variant="secondary" label="Task" canAssign={canAssign} currentUserId={user.id} defaultCompanyId={acc.companyId} prefill={{ title, description, category: "On-Page SEO", sourceType: "gsc_opportunity", sourceId }} />;

  const OppTable = ({ title, desc, rows, kind, cols }: { title: string; desc: string; rows: any[]; kind: "query" | "page"; cols: "position" | "clicks" | "impressions" | "ctr" }) => (
    <Card>
      <CardHeader title={`${title} (${rows.length})`} description={desc} />
      {rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((x) => (
            <li key={x.key} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <span className="min-w-0 flex-1 truncate" title={x.key}>{kind === "page" ? short(x.key) : x.key}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted">
                {cols === "position" && <>pos {x.prevPosition?.toFixed(1) ?? "—"} → <b className="text-ink">{x.position.toFixed(1)}</b></>}
                {cols === "clicks" && <>clicks {x.prevClicks} → <b className="text-ink">{x.clicks}</b></>}
                {cols === "impressions" && <>impr. {fmtInt(x.prevImpressions)} → <b className="text-ink">{fmtInt(x.impressions)}</b></>}
                {cols === "ctr" && <>{fmtInt(x.impressions)} impr. · CTR <b className="text-ink">{fmtPct(x.ctr)}</b> at pos {x.position.toFixed(1)}</>}
              </span>
              {taskBtn(
                `${title.replace(/s$/, "")}: ${kind === "page" ? short(x.key) : `"${x.key}"`}`,
                `From Search Console (${acc.siteUrl}, ${range.label}).\n${kind === "page" ? `Page: ${x.key}` : `Query: ${x.key}`}\nClicks ${x.prevClicks} → ${x.clicks}, impressions ${x.prevImpressions} → ${x.impressions}, CTR ${fmtPct(x.ctr)}, position ${x.prevPosition?.toFixed(1) ?? "—"} → ${x.position.toFixed(1)}.\n\n${desc}`,
                `${acc.id}:${kind}:${x.key}`.slice(0, 500),
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-muted">Nothing flagged for this period.</p>
      )}
    </Card>
  );

  const sitemaps = (acc.sitemaps as any[] | null) ?? [];

  return (
    <>
      <PageHeader
        title="Google Search Console"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceLabel source={r.source} /> {acc.company.name} · {acc.siteUrl} · {range.label}{r.comparable ? ` vs previous ${range.days} days` : " · no comparison"} · synced {fmtDateTime(acc.lastSyncedAt)}
          </span>
        }
        actions={
          <>
            <ParamSelect name="accountId" value={acc.id} label="Search Console property" options={accounts.map((a) => ({ value: a.id, label: `${a.company.name} — ${a.siteUrl}` }))} />
            <RangePicker range={range.key} from={sp.from} to={sp.to} />
          </>
        }
      />
      {acc.lastError && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Last sync failed: {acc.lastError}</p>}
      <p className="mb-4 text-xs text-muted">Search Console data lags 2–3 days, so ranges end on the latest day with data ({r.coverage.to ? r.coverage.to.toISOString().slice(0, 10) : "—"}).</p>
      {r.coverage.partial && r.coverage.from && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Data in MarketingHub starts on {r.coverage.from.toISOString().slice(0, 10)} — this range is only partly covered and no comparison is shown.</p>}
      {r.totalsFromQueries && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Totals are the sum of the imported query rows (no daily-total rows were imported). Google's own totals are higher because they include anonymised queries.</p>}
      {acc.truncated && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Some days exceeded Google's API row limit; very long-tail queries/pages for those days may be missing (totals are unaffected).</p>}
      {!r.comparable && r.hasData && <p className="mb-4 text-xs text-muted">Period-over-period opportunities (gaining/losing keywords, pages losing clicks or gaining impressions) need a fully synced previous period.</p>}
      {!r.hasData ? (
        <Card>
          <EmptyState icon={<Search className="size-5" />} title="No data for this period yet" description={acc.integrationId ? "The first sync may still be running — refresh in a minute." : "Import a CSV for this manual source in Settings → Integrations → Google."} />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <MetricCard label="Total clicks" value={fmtInt(t.clicks)} cur={t.clicks} prev={p?.clicks} />
            <MetricCard label="Total impressions" value={fmtInt(t.impressions)} cur={t.impressions} prev={p?.impressions} />
            <MetricCard label="Average CTR" value={fmtPct(t.ctr, 2)} cur={t.ctr} prev={p?.ctr} />
            <MetricCard label="Average position" value={t.position.toFixed(1)} cur={t.position} prev={p?.position} invert abs />
          </div>
          <Card className="mt-6">
            <CardHeader title="Search performance trend" />
            <div className="p-4">
              <MultiLine data={r.trend.map((d) => ({ date: d.date.slice(5), clicks: d.clicks, impressions: d.impressions }))} lines={[{ key: "clicks", label: "Clicks", color: "#6366f1" }, { key: "impressions", label: "Impressions", color: "#94a3b8", axis: "right" }]} />
            </div>
          </Card>

          <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted">Opportunities — turn any of these into an assigned SEO task</h2>
          <div className="grid gap-6 xl:grid-cols-2">
            <OppTable title="Keywords gaining rankings" desc="Average position improved by 1+ places" rows={op.gainingKeywords} kind="query" cols="position" />
            <OppTable title="Keywords losing rankings" desc="Average position dropped by 1+ places" rows={op.losingKeywords} kind="query" cols="position" />
            <OppTable title="Pages losing clicks" desc="Clicks fell 20%+ versus the previous period" rows={op.pagesLosingClicks} kind="page" cols="clicks" />
            <OppTable title="Pages gaining impressions" desc="Growing visibility — make sure titles & content convert it into clicks" rows={op.pagesGainingImpressions} kind="page" cols="impressions" />
            <OppTable title="High impressions, low CTR" desc="Ranks on page 1 but CTR is under half the typical rate for its position — rewrite title & meta description" rows={op.lowCtrPages} kind="page" cols="ctr" />
            <OppTable title="Striking-distance keywords" desc="Positions 11–20 with solid impressions — content optimisation can push them onto page 1" rows={op.strikingDistance} kind="query" cols="position" />
          </div>

          <div className="mt-8 grid gap-6 xl:grid-cols-2">
            {(["queries", "pages"] as const).map((k) => (
              <Card key={k}>
                <CardHeader title={k === "queries" ? "Top queries" : "Top pages"} description="vs previous period" />
                <Table>
                  <thead>
                    <tr>
                      <Th>{k === "queries" ? "Query" : "Page"}</Th>
                      <Th className="text-right">Clicks</Th>
                      <Th className="text-right">Impr.</Th>
                      <Th className="text-right">CTR</Th>
                      <Th className="text-right">Position</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {r[k].slice(0, 25).map((x) => (
                      <tr key={x.key}>
                        <Td className="max-w-[260px]">
                          <span className="block truncate" title={x.key}>{k === "pages" ? short(x.key) : x.key}</span>
                        </Td>
                        <Td className="text-right tabular-nums">
                          {fmtInt(x.clicks)} <Delta cur={x.clicks} prev={x.prevClicks} />
                        </Td>
                        <Td className="text-right tabular-nums">{fmtInt(x.impressions)}</Td>
                        <Td className="text-right tabular-nums">{fmtPct(x.ctr)}</Td>
                        <Td className="text-right tabular-nums">
                          {x.position.toFixed(1)} {x.prevPosition != null && <Delta cur={x.position} prev={x.prevPosition} invert abs />}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            ))}
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card>
              <CardHeader title="Countries" />
              <ul className="divide-y divide-line text-sm">
                {r.countries.map((c) => (
                  <li key={c.key} className="flex justify-between px-5 py-2">
                    <span className="uppercase">{c.key}</span>
                    <span className="tabular-nums text-muted">{fmtInt(c.clicks)} clicks · {fmtInt(c.impressions)} impr.</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Devices" />
              <ul className="divide-y divide-line text-sm">
                {r.devices.map((c) => (
                  <li key={c.key} className="flex justify-between px-5 py-2">
                    <span className="capitalize">{c.key.toLowerCase()}</span>
                    <span className="tabular-nums text-muted">{fmtInt(c.clicks)} clicks · CTR {fmtPct(c.ctr)} · pos {c.position.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Search appearance" />
              {r.appearance.length ? (
                <ul className="divide-y divide-line text-sm">
                  {r.appearance.map((c) => (
                    <li key={c.key} className="flex justify-between px-5 py-2">
                      <span>{c.key.replaceAll("_", " ").toLowerCase()}</span>
                      <span className="tabular-nums text-muted">{fmtInt(c.clicks)} clicks</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 py-4 text-sm text-muted">No rich-result appearance data.</p>
              )}
            </Card>
          </div>
        </>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Sitemaps" description="From the Search Console API" />
          {sitemaps.length ? (
            <ul className="divide-y divide-line text-sm">
              {sitemaps.map((s) => (
                <li key={s.path} className="px-5 py-2.5">
                  <p className="truncate font-medium">{s.path}</p>
                  <p className="text-xs text-muted">
                    Last read {s.lastDownloaded ? new Date(s.lastDownloaded).toLocaleDateString() : "—"} · {(s.contents ?? []).map((c: any) => `${c.submitted} submitted / ${c.indexed ?? "?"} indexed`).join(", ")}
                    {Number(s.errors) > 0 && <Badge tone="red" className="ml-2">{s.errors} errors</Badge>}
                    {Number(s.warnings) > 0 && <Badge tone="amber" className="ml-2">{s.warnings} warnings</Badge>}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No sitemaps reported{acc.integrationId ? "" : " (manual source)"}.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="URL inspection" description="Index status of a single URL (Search Console API)" />
          <div className="p-5">
            <UrlInspector accountId={acc.id} enabled={!!acc.integrationId} />
          </div>
        </Card>
      </div>
      <p className="mt-4 text-xs text-muted">
        Full page-indexing coverage reports aren't available through Google's API — use URL inspection for individual pages and the SEO audit crawler for site-wide checks. <Link className="text-brand-600 hover:underline" href="/seo/audits">SEO audits</Link>
      </p>
    </>
  );
}
