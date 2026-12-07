import Link from "next/link";
import { Megaphone } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { companyWhere, getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { db } from "@/lib/db";
import { scopedAdAccounts } from "@/lib/ads/accounts";
import { adsOverview, adsReport, type AdLevel } from "@/lib/ads/reports";
import { formatCustomerId } from "@/lib/ads/mappers";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, StatusBadge, Table, Tabs, Td, Th } from "@/components/ui";
import { MultiLine, ParamSelect, RangePicker } from "@/components/google/controls";
import { MetricCard, SourceLabel, fmtInt, fmtPct } from "@/components/google/metric";
import { CsvImportButton, SyncButton } from "@/components/manual/csv-import";
import { AddAdAccount, BudgetEditor, DeleteAdAccount } from "@/components/ads/ads-forms";
import { fmtDate, fmtDateTime, qs } from "@/lib/utils";

export const metadata = { title: "Advertising" };

const money = (v: number | null | undefined, currency: string, digits = 2) => (v == null ? "—" : new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: digits, minimumFractionDigits: digits === 0 ? 0 : undefined }).format(v));
const num = (v: number | null | undefined, d = 0) => (v == null ? "—" : d ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : fmtInt(v));

export default async function AdsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const accounts = await scopedAdAccounts(user, companyId);
  const manager = user.role !== "MEMBER";
  const companies = manager ? await db.company.findMany({ where: companyWhere(await getScope(user)), select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
  const acc = accounts.find((a) => a.id === sp.accountId) ?? accounts[0];
  const add = manager && companies.length > 0 && <AddAdAccount companies={companies} defaultCompanyId={companyId ?? acc?.companyId} />;

  if (!acc) {
    return (
      <>
        <PageHeader title="Advertising" description="Meta Ads and Google Ads performance for your own (authorized) ad accounts." actions={add} />
        <Card>
          <EmptyState
            icon={<Megaphone className="size-5" />}
            title="No ad accounts linked"
            description="Connect Meta (Settings → Integrations → Meta) or Google Ads (Settings → Integrations → Google) and link the client's ad account — or add a manual account and import its numbers by CSV."
            action={can(user.role, "integration.view") && <span className="flex gap-2"><LinkButton href="/settings/integrations/meta" variant="secondary">Meta</LinkButton><LinkButton href="/settings/integrations/google" variant="secondary">Google Ads</LinkButton></span>}
          />
        </Card>
      </>
    );
  }

  const r = await adsReport(user, acc.id, sp);
  const overview = accounts.length > 1 ? await adsOverview(user, companyId, sp) : [];
  const t = r.totals;
  const p = r.prev;
  const cur = acc.currency;
  const meta = acc.platform === "META";
  const manual = acc.source === "MANUAL";
  const level = r.level as AdLevel;
  const groupLabel = meta ? "Ad sets" : "Ad groups";
  const tabs = [
    { key: "campaign", label: "Campaigns" },
    { key: "adgroup", label: groupLabel },
    { key: "ad", label: "Ads" },
    ...(meta ? [] : [{ key: "keyword", label: "Keywords" }, { key: "search_terms", label: "Search terms" }]),
  ];
  const base = { accountId: acc.id, range: sp.range, from: sp.from, to: sp.to, level: sp.level, campaignId: sp.campaignId };
  const pace = r.pacing;

  return (
    <>
      <PageHeader
        title="Advertising"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceLabel source={r.source} /> {acc.company.name} · {meta ? "Meta Ads" : "Google Ads"} · {cur} · {r.range.label}
            {r.comparable ? ` vs previous ${r.range.days} days` : " · no comparison"} · {manual ? `last import ${fmtDateTime(acc.lastSyncedAt)}` : `synced ${fmtDateTime(acc.lastSyncedAt)}`}
          </span>
        }
        actions={
          <>
            <ParamSelect name="accountId" value={acc.id} label="Ad account" options={accounts.map((a) => ({ value: a.id, label: `${a.company.name} — ${a.name} (${a.platform === "META" ? "Meta" : "Google"}${a.source === "MANUAL" ? ", manual" : ""})` }))} />
            <RangePicker range={r.range.key} from={sp.from} to={sp.to} />
            {add}
          </>
        }
      />
      {acc.lastError && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Last sync failed: {acc.lastError}</p>}
      {r.coverage.partial && r.coverage.from && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Data in MarketingHub starts on {fmtDate(r.coverage.from)} — totals cover only the synced part of this range and no comparison is shown.</p>}

      {overview.length > 1 && (
        <Card className="mb-6">
          <CardHeader title="All ad accounts" description="Each account in its own currency — amounts in different currencies are never added together." />
          <Table>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th className="text-right">Spend</Th>
                <Th className="text-right">Clicks</Th>
                <Th className="text-right">CTR</Th>
                <Th className="text-right">Conversions</Th>
                <Th className="text-right">Leads</Th>
                <Th>Month budget</Th>
              </tr>
            </thead>
            <tbody>
              {overview.map((o) => (
                <tr key={o.account.id} className={o.account.id === acc.id ? "bg-brand-50/40" : ""}>
                  <Td>
                    <Link href={`/ads${qs({ range: sp.range, from: sp.from, to: sp.to }, { accountId: o.account.id })}`} className="font-medium hover:text-brand-600">{o.account.name}</Link>
                    <span className="block text-xs text-muted">{o.account.company.name} · {o.account.platform === "META" ? "Meta" : "Google"}{o.account.source === "MANUAL" ? " · manual" : ""}</span>
                  </Td>
                  {o.totals ? (
                    <>
                      <Td className="text-right tabular-nums">{money(o.totals.spend, o.account.currency)}</Td>
                      <Td className="text-right tabular-nums">{num(o.totals.clicks)}</Td>
                      <Td className="text-right tabular-nums">{o.totals.ctr == null ? "—" : fmtPct(o.totals.ctr, 2)}</Td>
                      <Td className="text-right tabular-nums">{num(o.totals.conversions, 1)}</Td>
                      <Td className="text-right tabular-nums">{num(o.totals.leads)}</Td>
                    </>
                  ) : (
                    <Td colSpan={5} className="text-right text-xs text-muted">no data for this period</Td>
                  )}
                  <Td className="w-48">{o.pacing.budget == null ? <span className="text-xs text-muted">not set</span> : <><BudgetBar pct={o.pacing.pct ?? 0} /><span className="text-[11px] text-muted">{fmtPct(o.pacing.pct ?? 0, 0)} of {money(o.pacing.budget, o.account.currency, 0)}</span></>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{acc.name}</span>
        <span className="text-xs text-muted">{manual ? "manual account" : meta ? acc.externalId : formatCustomerId(acc.externalId)}{acc.timeZone ? ` · ${acc.timeZone}` : ""}</span>
        {acc.status && <StatusBadge status={acc.status} />}
        <span className="ml-auto flex flex-wrap gap-2">
          {manager && !manual && acc.integrationId && <SyncButton url={`/api/v1/ads/accounts/${acc.id}/sync`} />}
          {manager && manual && (
            <CsvImportButton
              url={`/api/v1/ads/accounts/${acc.id}/import`}
              title={`Import campaign data — ${acc.name}`}
              help={<>One row per campaign per day. Required: <code>Date</code> (YYYY-MM-DD), <code>Campaign</code>, <code>Spend</code> (in {cur}), <code>Impressions</code>, <code>Clicks</code>. Optional: <code>Reach</code>, <code>Link clicks</code>, <code>Leads</code>, <code>Conversions</code>, <code>Conversion value</code>. Export them from the ad platform's reports.</>}
            />
          )}
          {manager && <BudgetEditor accountId={acc.id} currency={cur} value={acc.monthlyBudget == null ? null : Number(acc.monthlyBudget)} />}
          {manager && (manual || user.role === "SUPER_ADMIN") && <DeleteAdAccount id={acc.id} name={acc.name} />}
        </span>
      </div>

      {!r.hasData ? (
        <Card>
          <EmptyState icon={<Megaphone className="size-5" />} title="No delivery in this period" description={manual ? "Import a CSV with the account's campaign data." : acc.lastSyncedAt ? "The account had no impressions or spend in this period." : "The first sync may still be running — refresh in a minute."} />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
            <MetricCard label="Spend" value={money(t.spend, cur)} cur={t.spend} prev={p?.spend} />
            <MetricCard label="Impressions" value={num(t.impressions)} cur={t.impressions} prev={p?.impressions} />
            {meta && <MetricCard label="Reach" value={num(t.reach)} cur={t.reach ?? 0} prev={t.reach == null ? undefined : p?.reach} hint="Sum of daily reach — people reached on several days count again" />}
            <MetricCard label="Clicks" value={num(t.clicks)} cur={t.clicks} prev={p?.clicks} />
            {/* A ratio without a value this period gets no comparison (it would read as −100%). */}
            <MetricCard label="CTR" value={t.ctr == null ? "—" : fmtPct(t.ctr, 2)} cur={t.ctr ?? 0} prev={t.ctr == null ? undefined : p?.ctr} />
            <MetricCard label="CPC" value={money(t.cpc, cur)} cur={t.cpc ?? 0} prev={t.cpc == null ? undefined : p?.cpc} invert />
            <MetricCard label="CPM" value={money(t.cpm, cur)} cur={t.cpm ?? 0} prev={t.cpm == null ? undefined : p?.cpm} invert />
            {meta && <MetricCard label="Leads" value={num(t.leads)} cur={t.leads ?? 0} prev={t.leads == null ? undefined : p?.leads} hint={t.leads == null ? "No lead results reported" : undefined} />}
            {meta && <MetricCard label="Cost per lead" value={money(t.costPerLead, cur)} cur={t.costPerLead ?? 0} prev={t.costPerLead == null ? undefined : p?.costPerLead} invert />}
            <MetricCard label={meta ? "Purchases" : "Conversions"} value={num(t.conversions, 1)} cur={t.conversions ?? 0} prev={t.conversions == null ? undefined : p?.conversions} hint={t.conversions == null ? "No conversions reported" : undefined} />
            <MetricCard label="Cost / conversion" value={money(t.costPerConversion, cur)} cur={t.costPerConversion ?? 0} prev={t.costPerConversion == null ? undefined : p?.costPerConversion} invert />
            <MetricCard label="Conversion value" value={money(t.conversionValue, cur)} cur={t.conversionValue ?? 0} prev={t.conversionValue == null ? undefined : p?.conversionValue} hint={t.roas != null ? `ROAS ${t.roas.toFixed(2)}×` : undefined} />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Daily performance" description={`Spend (${cur}), clicks and ${meta ? "leads" : "conversions"}`} />
              <div className="p-4">
                <MultiLine data={r.trend.map((d) => ({ date: d.date.slice(5), spend: Math.round(d.spend * 100) / 100, clicks: d.clicks, result: meta ? d.leads : d.conversions }))} lines={[{ key: "spend", label: `Spend (${cur})`, color: "#6366f1" }, { key: "clicks", label: "Clicks", color: "#0ea5e9", axis: "right" }, { key: "result", label: meta ? "Leads" : "Conversions", color: "#10b981", axis: "right" }]} />
              </div>
            </Card>
            <Card>
              <CardHeader title={`Budget — ${pace.month}`} description="Month-to-date, in the account's time zone" />
              <div className="space-y-4 p-5 text-sm">
                {pace.budget == null ? (
                  <p className="text-muted">No monthly budget set. {manager ? "Set one to get pacing and overspend alerts." : "A manager can set one."}</p>
                ) : (
                  <>
                    <div>
                      <div className="mb-1 flex justify-between"><span>Spent</span><span className="font-medium">{money(pace.spend, cur)} of {money(pace.budget, cur)}</span></div>
                      <BudgetBar pct={pace.pct ?? 0} />
                      <p className="mt-1 text-xs text-muted">{fmtPct(pace.pct ?? 0, 0)} used · day {pace.daysElapsed} of {pace.daysInMonth} ({fmtPct(pace.daysElapsed / pace.daysInMonth, 0)} of the month)</p>
                    </div>
                    {pace.projected != null && (
                      <p className={pace.projectedPct != null && pace.projectedPct > 1.05 ? "text-rose-700" : pace.projectedPct != null && pace.projectedPct < 0.85 ? "text-amber-700" : "text-emerald-700"}>
                        Projected month total: <b>{money(pace.projected, cur)}</b> ({fmtPct(pace.projectedPct ?? 0, 0)} of budget) — based on complete days with data{pace.dataThrough ? ` (through ${fmtDate(pace.dataThrough)})` : ""}.
                      </p>
                    )}
                    {pace.stale && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{pace.dataThrough ? `Data only runs through ${fmtDate(pace.dataThrough)}` : "No complete day of data yet"} — spend so far is a minimum, and overspend projections are paused until the data is current.</p>}
                  </>
                )}
                {pace.dailyBudgetTotal != null && <p className="text-xs text-muted">Active campaign daily budgets: {money(pace.dailyBudgetTotal, cur)}/day (≈ {money(pace.dailyBudgetTotal * pace.daysInMonth, cur, 0)} per month){meta ? "; ad-set budgets are shown per ad set." : "."}</p>}
              </div>
            </Card>
          </div>

          <div className="mt-6">
            <Tabs active={level} tabs={tabs.map((x) => ({ key: x.key, label: x.label, href: `/ads${qs(base, { level: x.key === "campaign" ? null : x.key })}` }))} />
          </div>
          <Card>
            {level !== "campaign" && r.campaigns.length > 0 && (
              <div className="flex items-center justify-end border-b border-line px-5 py-3">
                <ParamSelect name="campaignId" value={sp.campaignId ?? ""} label="Campaign" options={[{ value: "", label: "All campaigns" }, ...r.campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
              </div>
            )}
            {r.rows.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>{level === "search_terms" ? "Search term" : level === "keyword" ? "Keyword" : level === "adgroup" ? groupLabel.slice(0, -1) : level === "ad" ? "Ad" : "Campaign"}</Th>
                    {level === "campaign" && <Th className="text-right">Budget</Th>}
                    {level === "keyword" && <Th className="text-right">Quality Score</Th>}
                    <Th className="text-right">Spend</Th>
                    <Th className="text-right">Impr.</Th>
                    <Th className="text-right">Clicks</Th>
                    <Th className="text-right">CTR</Th>
                    <Th className="text-right">CPC</Th>
                    {meta && <Th className="text-right">Leads</Th>}
                    {meta && <Th className="text-right">CPL</Th>}
                    <Th className="text-right">{meta ? "Purchases" : "Conv."}</Th>
                    <Th className="text-right">Cost / conv.</Th>
                    <Th className="text-right">Conv. value</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.key}>
                      <Td className="max-w-[320px]">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium" title={x.name}>{x.name}</span>
                          {x.status && <StatusBadge status={x.status} />}
                          {x.removed && <Badge>removed</Badge>}
                        </span>
                        {x.sub && <span className="block truncate text-xs text-muted" title={x.sub}>{x.sub}</span>}
                      </Td>
                      {level === "campaign" && <Td className="text-right tabular-nums">{x.budget != null ? money(x.budget, cur) : x.lifetimeBudget != null ? <span title="Lifetime budget">{money(x.lifetimeBudget, cur, 0)} <span className="text-[10px] text-muted">lifetime</span></span> : "—"}</Td>}
                      {level === "keyword" && <Td className="text-right tabular-nums">{x.qualityScore == null ? <span className="text-xs text-muted">n/a</span> : <Badge tone={x.qualityScore >= 7 ? "green" : x.qualityScore >= 5 ? "amber" : "red"}>{x.qualityScore}/10</Badge>}</Td>}
                      <Td className="text-right tabular-nums">{money(x.spend, cur)}</Td>
                      <Td className="text-right tabular-nums">{num(x.impressions)}</Td>
                      <Td className="text-right tabular-nums">{num(x.clicks)}</Td>
                      <Td className="text-right tabular-nums">{x.ctr == null ? "—" : fmtPct(x.ctr, 2)}</Td>
                      <Td className="text-right tabular-nums">{money(x.cpc, cur)}</Td>
                      {meta && <Td className="text-right tabular-nums">{num(x.leads)}</Td>}
                      {meta && <Td className="text-right tabular-nums">{money(x.costPerLead, cur)}</Td>}
                      <Td className="text-right tabular-nums">{num(x.conversions, 1)}</Td>
                      <Td className="text-right tabular-nums">{money(x.costPerConversion, cur)}</Td>
                      <Td className="text-right tabular-nums">{money(x.conversionValue, cur)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className="px-5 py-6 text-sm text-muted">{manual && level !== "campaign" ? "Manual imports are campaign-level only." : "No delivery at this level in the selected period."}</p>
            )}
          </Card>
          <p className="mt-3 text-xs text-muted">
            {meta
              ? "Leads and purchases are the results Meta reports with each ad set's own attribution setting, as in Ads Manager (“lead” and “purchase” actions, never double-counted). Recent days can still change as conversions are attributed — they are re-synced."
              : "Conversions are Google Ads primary conversion actions as reported by Google. Quality Score is shown only where Google provides one (not for every keyword). Recent days are re-synced as conversions are attributed."}
          </p>
        </>
      )}
    </>
  );
}

/** Budget usage bar: green while on budget, amber from 80%, red when over. */
function BudgetBar({ pct }: { pct: number }) {
  const color = pct > 1 ? "bg-rose-500" : pct >= 0.8 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, pct * 100)}%` }} />
    </div>
  );
}