import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getActiveCompanyId } from "@/lib/context";
import { ga4Report, scopedGa4Accounts } from "@/lib/google/reports";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, Progress, SourceBadge, Table, Td, Th } from "@/components/ui";
import { MultiLine, ParamSelect, RangePicker } from "@/components/google/controls";
import { Delta, MetricCard, SourceLabel, fmtDur, fmtInt, fmtPct } from "@/components/google/metric";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Google Analytics" };

const CHANNEL_GROUPS: Record<string, string> = { "Organic Search": "Organic", Direct: "Direct", Referral: "Referral", "Organic Social": "Social", "Paid Social": "Paid", "Paid Search": "Paid", "Cross-network": "Paid", Display: "Paid", "Paid Video": "Paid", "Paid Shopping": "Paid", "Paid Other": "Paid" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const accounts = await scopedGa4Accounts(user, companyId);
  const acc = accounts.find((a) => a.id === sp.accountId) ?? accounts[0];

  if (!acc) {
    return (
      <>
        <PageHeader title="Google Analytics 4" description="Traffic, engagement and conversions per company and website." />
        <Card>
          <EmptyState icon={<BarChart3 className="size-5" />} title="No Analytics property linked" description="Connect the company's Google account and link its GA4 property — or add a manual source and import data by CSV." action={user.role !== "MEMBER" && <LinkButton href={`/settings/integrations/google${companyId ? `?companyId=${companyId}` : ""}`}>Set up Google</LinkButton>} />
        </Card>
      </>
    );
  }
  const r = await ga4Report(user, acc.id, sp);
  const range = r.range;
  const t = r.totals;
  const p = r.prev ?? undefined;
  // Traffic source groups for the spec's Organic / Direct / Referral / Social / Paid view
  const groups = new Map<string, number>();
  for (const c of r.channels) groups.set(CHANNEL_GROUPS[c.name] ?? "Other", (groups.get(CHANNEL_GROUPS[c.name] ?? "Other") ?? 0) + c.sessions);
  const maxPage = r.pages[0]?.sessions ?? 1;

  return (
    <>
      <PageHeader
        title="Google Analytics 4"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceLabel source={r.source} /> {acc.company.name}
            {acc.website && <> · {acc.website.name}</>} · {range.label}{r.comparable ? ` vs previous ${range.days} days` : " · no comparison"} · synced {fmtDateTime(acc.lastSyncedAt)}
          </span>
        }
        actions={
          <>
            <ParamSelect name="accountId" value={acc.id} label="GA4 property" options={accounts.map((a) => ({ value: a.id, label: `${a.company.name} — ${a.displayName ?? a.propertyId}` }))} />
            <RangePicker range={range.key} from={sp.from} to={sp.to} />
          </>
        }
      />
      {acc.lastError && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Last sync failed: {acc.lastError}</p>}
      {r.coverage.partial && r.coverage.from && (
        <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Data in MarketingHub starts on {r.coverage.from.toISOString().slice(0, 10)} — totals cover only the synced part of this range and no comparison is shown.</p>
      )}
      {!r.hasData ? (
        <Card>
          <EmptyState icon={<BarChart3 className="size-5" />} title="No data for this period yet" description={acc.integrationId ? "The first sync may still be running — refresh in a minute." : "Import a CSV for this manual source in Settings → Integrations → Google."} />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <MetricCard label="Total users" value={fmtInt(t.users)} cur={t.users} prev={p?.users} hint={r.usersExact ? undefined : "Sum of daily users (may double-count)"} />
            <MetricCard label="New users" value={fmtInt(t.newUsers)} cur={t.newUsers} prev={p?.newUsers} />
            <MetricCard label="Sessions" value={fmtInt(t.sessions)} cur={t.sessions} prev={p?.sessions} />
            <MetricCard label="Engaged sessions" value={fmtInt(t.engagedSessions)} cur={t.engagedSessions} prev={p?.engagedSessions} />
            <MetricCard label="Engagement rate" value={fmtPct(t.engagementRate)} cur={t.engagementRate} prev={p?.engagementRate} />
            <MetricCard label="Avg. engagement time" value={fmtDur(t.avgEngagementSec)} cur={t.avgEngagementSec} prev={p?.avgEngagementSec} />
            <MetricCard label="Key events (conversions)" value={fmtInt(t.conversions)} cur={t.conversions} prev={p?.conversions} />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Traffic trend" description="Daily sessions, users and key events" />
              <div className="p-4">
                <MultiLine data={r.trend.map((d) => ({ ...d, date: d.date.slice(5) }))} lines={[{ key: "sessions", label: "Sessions", color: "#6366f1" }, { key: "users", label: "Users", color: "#0ea5e9" }, { key: "conversions", label: "Key events", color: "#10b981", axis: "right" }]} />
              </div>
            </Card>
            <Card>
              <CardHeader title="Traffic sources" description="Sessions by source type" />
              <ul className="space-y-3 p-5 text-sm">
                {["Organic", "Direct", "Referral", "Social", "Paid", "Other"].map((g) => {
                  const v = groups.get(g) ?? 0;
                  return (
                    <li key={g}>
                      <div className="mb-1 flex justify-between">
                        <span>{g}</span>
                        <span className="text-muted">
                          {fmtInt(v)} · {t.sessions ? fmtPct(v / t.sessions, 0) : "0%"}
                        </span>
                      </div>
                      <Progress value={t.sessions ? (v / t.sessions) * 100 : 0} />
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title="Channels" description="Default channel group" />
              <Table>
                <thead>
                  <tr>
                    <Th>Channel</Th>
                    <Th className="text-right">Sessions</Th>
                    <Th className="text-right">vs prev.</Th>
                    <Th className="text-right">Engagement</Th>
                    <Th className="text-right">Key events</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.channels.map((c) => (
                    <tr key={c.name}>
                      <Td>{c.name}</Td>
                      <Td className="text-right tabular-nums">{fmtInt(c.sessions)}</Td>
                      <Td className="text-right"><Delta cur={c.sessions} prev={c.prevSessions} /></Td>
                      <Td className="text-right tabular-nums">{fmtPct(c.engagementRate, 0)}</Td>
                      <Td className="text-right tabular-nums">{fmtInt(c.conversions)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
            <Card>
              <CardHeader title="Top landing pages" description="Lead generation: key events per landing page. Synced as the top 50 pages per day, so long-tail pages may be undercounted." />
              <Table>
                <thead>
                  <tr>
                    <Th>Landing page</Th>
                    <Th className="text-right">Sessions</Th>
                    <Th className="text-right">Engagement</Th>
                    <Th className="text-right">Key events</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.pages.map((pg) => (
                    <tr key={pg.name}>
                      <Td className="max-w-[280px]">
                        <span className="block truncate" title={pg.name}>{pg.name}</span>
                        <Progress value={(pg.sessions / maxPage) * 100} className="mt-1 h-1" />
                      </Td>
                      <Td className="text-right tabular-nums">{fmtInt(pg.sessions)}</Td>
                      <Td className="text-right tabular-nums">{fmtPct(pg.engagementRate, 0)}</Td>
                      <Td className="text-right tabular-nums">{fmtInt(pg.conversions)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title="Countries" />
              <ul className="divide-y divide-line text-sm">
                {r.countries.map((c) => (
                  <li key={c.name} className="flex justify-between px-5 py-2">
                    <span>{c.name}</span>
                    <span className="tabular-nums text-muted">{fmtInt(c.sessions)} sessions · {fmtInt(c.users)} users*</span>
                  </li>
                ))}
              </ul>
              <p className="border-t border-line px-5 py-2 text-[11px] text-muted">*Breakdown users are summed per day and may double-count returning users. Top 25 countries per day are synced.</p>
            </Card>
            <Card>
              <CardHeader title="Devices" />
              <ul className="space-y-3 p-5 text-sm">
                {r.devices.map((d) => (
                  <li key={d.name}>
                    <div className="mb-1 flex justify-between capitalize">
                      <span>{d.name}</span>
                      <span className="text-muted">{t.sessions ? fmtPct(d.sessions / t.sessions, 0) : "—"}</span>
                    </div>
                    <Progress value={t.sessions ? (d.sessions / t.sessions) * 100 : 0} />
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
      <p className="mt-4 text-xs text-muted">
        Company-wise view follows the top-bar company selector. <Link href="/settings/integrations/google" className="text-brand-600 hover:underline">Manage Google connections</Link>
      </p>
    </>
  );
}
