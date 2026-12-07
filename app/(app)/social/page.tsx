import Link from "next/link";
import { CalendarDays, Share2 } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { companyWhere, getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { db } from "@/lib/db";
import { scopedSocialAccounts } from "@/lib/social/accounts";
import { socialReport } from "@/lib/social/reports";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { MultiLine, ParamSelect, RangePicker } from "@/components/google/controls";
import { MetricCard, SourceLabel, fmtInt, fmtPct } from "@/components/google/metric";
import { CsvImportButton, SyncButton } from "@/components/manual/csv-import";
import { AddSocialAccount, DeleteSocialAccount } from "@/components/social/account-forms";
import { fmtDate, fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Social media" };

const PLATFORM_LABEL: Record<string, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", LINKEDIN: "LinkedIn", X: "X", YOUTUBE: "YouTube" };
const n = (v: number | null | undefined) => (v == null ? "—" : fmtInt(v));

export default async function SocialPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const accounts = await scopedSocialAccounts(user, companyId);
  const manager = user.role !== "MEMBER";
  const companies = manager ? await db.company.findMany({ where: companyWhere(await getScope(user)), select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
  const acc = accounts.find((a) => a.id === sp.accountId) ?? accounts[0];

  const headerActions = (
    <>
      <LinkButton href="/social/calendar" variant="secondary" size="sm">
        <CalendarDays className="size-3.5" /> Content calendar
      </LinkButton>
      {manager && companies.length > 0 && <AddSocialAccount companies={companies} defaultCompanyId={companyId ?? acc?.companyId} />}
    </>
  );

  if (!acc) {
    return (
      <>
        <PageHeader title="Social media" description="Facebook Pages performance, followers and post engagement per company." actions={headerActions} />
        <Card>
          <EmptyState icon={<Share2 className="size-5" />} title="No social accounts yet" description="Connect the company's Meta login and link its Facebook Pages — or add a manual account to plan and approve posts and record numbers by hand." action={can(user.role, "integration.view") && <LinkButton href={`/settings/integrations/meta${companyId ? `?companyId=${companyId}` : ""}`}>Set up Meta</LinkButton>} />
        </Card>
      </>
    );
  }

  const r = await socialReport(user, acc.id, sp);
  const t = r.totals;
  const p = r.prev;
  const manual = acc.source === "MANUAL";
  const unavailable = new Set(acc.unavailableMetrics);

  return (
    <>
      <PageHeader
        title="Social media"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceLabel source={r.source} /> {acc.company.name} · {PLATFORM_LABEL[acc.platform]} · {r.range.label}
            {r.comparable ? ` vs previous ${r.range.days} days` : " · no comparison"} · {manual ? `last import ${fmtDateTime(acc.lastSyncedAt)}` : `synced ${fmtDateTime(acc.lastSyncedAt)}`}
          </span>
        }
        actions={
          <>
            <ParamSelect name="accountId" value={acc.id} label="Social account" options={accounts.map((a) => ({ value: a.id, label: `${a.company.name} — ${a.name} (${PLATFORM_LABEL[a.platform]}${a.source === "MANUAL" ? ", manual" : ""})` }))} />
            <RangePicker range={r.range.key} from={sp.from} to={sp.to} />
            {headerActions}
          </>
        }
      />
      {acc.lastError && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Last sync failed: {acc.lastError}</p>}
      {r.coverage.partial && r.coverage.from && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Data in MarketingHub starts on {fmtDate(r.coverage.from)} — totals cover only the synced part of this range and no comparison is shown.</p>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {acc.url && (
          <a href={acc.url} target="_blank" rel="noreferrer noopener" className="text-sm font-medium text-brand-600 hover:underline">
            {acc.name} ↗
          </a>
        )}
        {acc.businessName && <Badge>Portfolio: {acc.businessName}</Badge>}
        <span className="ml-auto flex flex-wrap gap-2">
          {manager && !manual && acc.integrationId && <SyncButton url={`/api/v1/social/accounts/${acc.id}/sync`} />}
          {manager && manual && (
            <CsvImportButton
              url={`/api/v1/social/accounts/${acc.id}/import`}
              title={`Import numbers — ${acc.name}`}
              help={<>Columns: <code>Date</code> (YYYY-MM-DD) plus any of <code>Reach</code>, <code>Impressions</code>, <code>Engagement</code>, <code>Followers</code> (total that day), <code>New followers</code>, <code>Video views</code>, <code>Link clicks</code>, <code>Page views</code>. Copy them from the platform's own insights export.</>}
            />
          )}
          {manager && (manual || user.role === "SUPER_ADMIN") && <DeleteSocialAccount id={acc.id} name={acc.name} />}
        </span>
      </div>

      {!r.hasData ? (
        <Card>
          <EmptyState icon={<Share2 className="size-5" />} title="No data for this period yet" description={manual ? "Import the account's numbers (CSV) or record post performance on published posts." : "The first sync may still be running — refresh in a minute."} />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard label="Followers" value={n(r.followers.current)} cur={r.followers.current ?? 0} prev={undefined} hint={r.followers.growth != null ? `${r.followers.growth >= 0 ? "+" : ""}${fmtInt(r.followers.growth)} in this period` : t.newFollowers != null ? `+${fmtInt(t.newFollowers)} new followers` : "growth not available"} />
            <MetricCard label="Reach" value={n(t.reach)} cur={t.reach ?? 0} prev={t.reach == null ? undefined : p?.reach} hint={t.reach == null ? (unavailable.has("reach") ? "Not provided by Meta for this page" : "Not available") : "Sum of daily reach — people reached on several days count again"} />
            <MetricCard label="Impressions / views" value={n(t.impressions)} cur={t.impressions ?? 0} prev={t.impressions == null ? undefined : p?.impressions} hint={t.impressions == null ? "Not available" : undefined} />
            <MetricCard label="Engagements" value={n(t.engagement)} cur={t.engagement ?? 0} prev={t.engagement == null ? undefined : p?.engagement} hint={t.engagement == null ? "Not available" : undefined} />
            <MetricCard label="Engagement rate" value={r.postTotals.engagementRate == null ? "—" : fmtPct(r.postTotals.engagementRate)} cur={0} prev={undefined} hint={r.postTotals.engagementRate == null ? "Needs post reach & interactions" : `Reactions + comments + shares ÷ reach, ${r.postTotals.measured} post(s)`} />
            <MetricCard label="Video views" value={n(t.videoViews ?? r.postTotals.videoViews)} cur={t.videoViews ?? 0} prev={t.videoViews == null ? undefined : p?.videoViews} hint={t.videoViews == null && r.postTotals.videoViews != null ? "Views of videos published in this period" : t.videoViews == null ? "Not available" : undefined} />
            <MetricCard label="Link / post clicks" value={n(t.linkClicks ?? r.postTotals.clicks)} cur={t.linkClicks ?? 0} prev={t.linkClicks == null ? undefined : p?.linkClicks} hint={t.linkClicks == null && r.postTotals.clicks != null ? "Clicks on posts published in this period" : undefined} />
            <MetricCard label="Posts published" value={fmtInt(r.postTotals.count)} cur={r.postTotals.count} prev={undefined} />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Reach & engagement" description="Daily values" />
              <div className="p-4">
                <MultiLine data={r.trend.map((d) => ({ date: d.date.slice(5), reach: d.reach, impressions: d.impressions, engagement: d.engagement }))} lines={[{ key: "reach", label: "Reach", color: "#6366f1" }, { key: "impressions", label: "Impressions / views", color: "#0ea5e9" }, { key: "engagement", label: "Engagements", color: "#10b981", axis: "right" }]} />
              </div>
            </Card>
            <Card>
              <CardHeader title="Follower growth" description={r.followers.asOf ? `Total followers, as of ${fmtDate(r.followers.asOf)}` : "Total followers"} />
              <div className="p-4">
                <MultiLine height={220} data={r.trend.filter((d) => d.followers != null).map((d) => ({ date: d.date.slice(5), followers: d.followers }))} lines={[{ key: "followers", label: "Followers", color: "#8b5cf6" }]} />
              </div>
            </Card>
          </div>

          <Card className="mt-6">
            <CardHeader title="Post performance" description="Posts published in this period — lifetime numbers as last synced or entered. Engagement = reactions + comments + shares." action={<LinkButton href={`/social/calendar?accountId=${acc.id}`} variant="ghost" size="sm">Open calendar →</LinkButton>} />
            {r.posts.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Post</Th>
                    <Th className="text-right">Reach</Th>
                    <Th className="text-right">Reactions</Th>
                    <Th className="text-right">Comments</Th>
                    <Th className="text-right">Shares</Th>
                    <Th className="text-right">Clicks</Th>
                    <Th className="text-right">Video views</Th>
                    <Th className="text-right">Eng. rate</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.posts.slice(0, 50).map((x) => (
                    <tr key={x.id}>
                      <Td className="max-w-[360px]">
                        <Link href={`/social/posts/${x.id}`} className="block truncate font-medium hover:text-brand-600">{x.title ?? x.caption?.slice(0, 90) ?? "(no caption)"}</Link>
                        <span className="text-xs text-muted">{fmtDateTime(x.publishedAt)} · {x.origin === "IMPORTED" ? "made on the platform" : "via MarketingHub"} {x.metricsSource && <>· {x.metricsSource === "API" ? "API" : "manual"}</>}</span>
                      </Td>
                      <Td className="text-right tabular-nums">{n(x.reach)}</Td>
                      <Td className="text-right tabular-nums">{n(x.reactions)}</Td>
                      <Td className="text-right tabular-nums">{n(x.comments)}</Td>
                      <Td className="text-right tabular-nums">{n(x.shares)}</Td>
                      <Td className="text-right tabular-nums">{n(x.clicks)}</Td>
                      <Td className="text-right tabular-nums">{n(x.videoViews)}</Td>
                      <Td className="text-right tabular-nums">{x.engagementRate == null ? "—" : fmtPct(x.engagementRate)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">No posts were published in this period.</p>
            )}
          </Card>
          {acc.unavailableMetrics.length > 0 && <p className="mt-3 text-xs text-muted">Not provided by the Meta API for this page: {acc.unavailableMetrics.join(", ")} — these are left empty rather than estimated.</p>}
        </>
      )}
    </>
  );
}
