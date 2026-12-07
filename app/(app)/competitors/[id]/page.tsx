import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { getCompetitor, ownDomains } from "@/lib/competitors/competitors";
import { adInsights, adLibrarySearchUrl, listAds, transparencyUrl } from "@/lib/competitors/ads";
import { domainKeywords, domainPages, snapshotHistory } from "@/lib/competitors/research";
import { latestScan } from "@/lib/competitors/scan";
import { sourcesReady } from "@/lib/competitors/pages";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { MultiLine } from "@/components/google/controls";
import { StackedBars } from "@/components/charts";
import { CsvImportButton } from "@/components/manual/csv-import";
import { ApiButton, CompetitorFormButton, DeleteCompetitorButton, ManualAdButton, ManualSnapshotButton } from "@/components/competitors/forms";
import { AdCard, n0, ProvenanceChip, SourcesHint } from "@/components/competitors/shared";
import { fmtDate, fmtDateTime, qs } from "@/lib/utils";
import { ScanPoller } from "./scan-poller";

export const metadata = { title: "Competitor" };

const TABS = ["overview", "keywords", "pages", "content", "ads", "backlinks"] as const;
type Tab = (typeof TABS)[number];
type ScanData = {
  homepage?: { url: string; title: string | null; metaDescription: string | null; h1: string[]; wordCount: number; schemaTypes: string[]; loadMs: number; lang: string | null };
  sitemap?: { found: boolean; urls: number; withLastmod: number; updated30d: number; updated90d: number };
  sections?: { path: string; pages: number; updated90d: number }[];
  content?: { urls: number; perMonth: { month: string; count: number }[]; avgWordCount: number | null; latest: { url: string; lastmod: string }[] };
  avgWordCount?: number | null;
  schemaTypes?: { type: string; pages: number }[];
  themes?: { term: string; count: number }[];
  pages?: { url: string; title: string | null; h1: string | null; wordCount: number; schemaTypes: string[] }[];
};

export default async function CompetitorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await requirePageUser();
  let c: Awaited<ReturnType<typeof getCompetitor>>;
  try {
    c = await getCompetitor(user, id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const scope = await getScope(user);
  const manager = scope.role !== "MEMBER";
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "overview";
  const [sources, websites, own] = await Promise.all([sourcesReady(), db.website.findMany({ where: { companyId: c.companyId, isActive: true }, select: { id: true, name: true } }), ownDomains(c.companyId)]);
  const href = (t: Tab, extra: Record<string, string | undefined> = {}) => `/competitors/${c.id}${qs({}, { tab: t === "overview" ? null : t, ...extra })}`;
  const adCount = await db.competitorAd.count({ where: { competitorId: c.id } });

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Competitors", href: `/competitors?companyId=${c.companyId}` }, { label: c.company.name }]}
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <a href={`https://${c.domain}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-brand-600">{c.domain} <ExternalLink className="size-3" /></a>
            {c.website ? <span>· compared with {c.website.name}</span> : <span>· compared with all sites</span>}
            {!c.isActive && <Badge>inactive</Badge>}
          </span>
        }
        actions={manager && (
          <>
            <CompetitorFormButton companyId={c.companyId} websites={websites} value={c} />
            <DeleteCompetitorButton id={c.id} name={c.name} />
          </>
        )}
      />
      {c.notes && <p className="mb-4 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{c.notes}</p>}
      <Tabs active={tab} tabs={TABS.map((t) => ({ key: t, label: t === "pages" ? "Top pages" : t === "content" ? "Website & content" : t[0].toUpperCase() + t.slice(1), href: href(t), ...(t === "ads" ? { count: adCount } : {}) }))} />
      {tab === "overview" && <Overview c={c} manager={manager} sources={sources} admin={user.role === "SUPER_ADMIN"} user={user} />}
      {tab === "keywords" && <Keywords c={c} manager={manager} sources={sources} user={user} q={sp.q} />}
      {tab === "pages" && <Pages c={c} manager={manager} sources={sources} user={user} />}
      {tab === "content" && <Content c={c} user={user} ownDomain={c.website ? own.find((o) => o.websiteId === c.websiteId)?.domain : own[0]?.domain} />}
      {tab === "ads" && <Ads c={c} manager={manager} sources={sources} user={user} sp={sp} admin={user.role === "SUPER_ADMIN"} />}
      {tab === "backlinks" && <Backlinks c={c} manager={manager} />}
    </>
  );
}

type C = Awaited<ReturnType<typeof getCompetitor>>;
type U = Awaited<ReturnType<typeof requirePageUser>>;
type S = Awaited<ReturnType<typeof sourcesReady>>;

async function Overview({ c, manager, sources, admin, user }: { c: C; manager: boolean; sources: S; admin: boolean; user: U }) {
  const hist = await snapshotHistory(user, c.companyId, c.domain);
  const last = hist.at(-1);
  const cards: [string, number | null | undefined, boolean?][] = [
    ["Organic keywords", last?.organicKeywords],
    ["In top 10", last?.organicTop10],
    ["Est. organic traffic / mo", last?.organicTraffic, true],
    ["Est. traffic value", last?.organicTrafficValue, true],
    ["Referring domains", last?.referringDomains],
    ["Backlinks", last?.backlinks],
    [last?.rankScale ?? "Authority", last?.domainRank],
  ];
  return (
    <>
      <SourcesHint dataForSeo={sources.dataForSeo} admin={admin} what="seo" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {last ? <ProvenanceChip source={last.source} provider={last.provider} at={last.date} /> : <span className="text-sm text-muted">No metrics yet.</span>}
        <span className="ml-auto flex flex-wrap gap-2">
          {manager && sources.dataForSeo && <ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId: c.companyId, domain: c.domain, parts: ["overview"] }} label={sources.ahrefs || sources.semrush ? "Refresh (DataForSEO)" : "Refresh metrics"} ok="Metrics refreshed" />}
          {manager && sources.ahrefs && <ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId: c.companyId, domain: c.domain, parts: ["overview"], provider: "ahrefs" }} label="Refresh (Ahrefs)" ok="Ahrefs metrics loaded" />}
          {manager && sources.semrush && <ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId: c.companyId, domain: c.domain, parts: ["overview"], provider: "semrush" }} label="Refresh (Semrush)" ok="Semrush metrics loaded" />}
          <ManualSnapshotButton companyId={c.companyId} domain={c.domain} />
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {cards.map(([label, v, est]) => (
          <div key={label} className="rounded-xl border border-line bg-white p-4 shadow-card">
            <p className="truncate text-xs font-medium text-muted">{label}</p>
            <p className="mt-1 text-xl font-semibold tracking-tight">{v == null ? "—" : `${est ? "≈ " : ""}${n0(v)}`}</p>
            {est && v != null && <p className="mt-0.5 text-[10px] text-amber-700">Provider estimate</p>}
          </div>
        ))}
      </div>
      <Card className="mt-6">
        <CardHeader title="History" description="One point per refresh or manual entry" />
        <div className="p-4">
          <MultiLine data={hist.map((h) => ({ date: fmtDate(h.date), "Est. traffic": h.organicTraffic, "Referring domains": h.referringDomains, Keywords: h.organicKeywords }))} lines={[{ key: "Est. traffic", label: "Est. traffic (estimate)", color: "#f59e0b" }, { key: "Keywords", label: "Organic keywords", color: "#6366f1" }, { key: "Referring domains", label: "Referring domains", color: "#10b981", axis: "right" }]} />
        </div>
        {hist.length > 0 && (
          <Table>
            <thead>
              <tr><Th>Date</Th><Th>Source</Th><Th className="text-right">Keywords</Th><Th className="text-right">Est. traffic</Th><Th className="text-right">Ref. domains</Th><Th className="text-right">Backlinks</Th><Th className="text-right">Authority</Th></tr>
            </thead>
            <tbody>
              {[...hist].reverse().slice(0, 20).map((h) => (
                <tr key={h.id}>
                  <Td>{fmtDate(h.date)}</Td>
                  <Td><ProvenanceChip source={h.source} provider={h.provider} /></Td>
                  <Td className="text-right tabular-nums">{n0(h.organicKeywords)}</Td>
                  <Td className="text-right tabular-nums">{h.organicTraffic == null ? "—" : `≈ ${n0(h.organicTraffic)}`}</Td>
                  <Td className="text-right tabular-nums">{n0(h.referringDomains)}</Td>
                  <Td className="text-right tabular-nums">{n0(h.backlinks)}</Td>
                  <Td className="text-right tabular-nums">{n0(h.domainRank)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

async function Keywords({ c, manager, sources, user, q }: { c: C; manager: boolean; sources: S; user: U; q?: string }) {
  const r = await domainKeywords(user, c.companyId, c.domain, { q, take: 200 });
  const first = r.items[0];
  return (
    <Card>
      <CardHeader
        title={`Keywords ${c.name} ranks for`}
        description={`${r.total.toLocaleString()} keywords${r.location ? ` · ${r.location}` : ""}${first ? ` · ${first.provider} · ${fmtDate(first.capturedAt)}` : ""}. Traffic per keyword is a provider estimate.`}
        action={
          <span className="flex flex-wrap gap-2">
            {manager && sources.dataForSeo && <ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId: c.companyId, domain: c.domain, parts: ["keywords"] }} label="Fetch keywords" ok="{keywords} keywords loaded" />}
            <CsvImportButton url={`/api/v1/competitor-research/import-keywords?companyId=${c.companyId}&domain=${encodeURIComponent(c.domain)}&tool=Semrush%2FAhrefs`} title={`Import keywords — ${c.domain}`} label="Import export" help={<>An organic keywords export from Semrush, Ahrefs or similar. Required: <code>Keyword</code>, <code>Position</code>. Optional: <code>Search Volume</code>, <code>URL</code>, <code>Traffic</code>, <code>CPC</code>, <code>Keyword Difficulty</code>. Replaces the current list for this domain.</>} />
          </span>
        }
      />
      <form className="border-b border-line px-5 py-3">
        <input type="hidden" name="tab" value="keywords" />
        <input name="q" defaultValue={q} placeholder="Filter keywords…" className="h-9 w-full max-w-xs rounded-lg border border-line px-3 text-sm" />
      </form>
      {r.items.length ? (
        <Table>
          <thead>
            <tr><Th>Keyword</Th><Th className="text-right">Position</Th><Th className="text-right">Volume</Th><Th className="text-right">Est. traffic</Th><Th className="text-right">KD</Th><Th className="text-right">CPC</Th><Th>URL</Th></tr>
          </thead>
          <tbody>
            {r.items.map((k) => (
              <tr key={k.id}>
                <Td className="font-medium">{k.keyword}{k.intent && <span className="ml-2 text-[11px] text-muted">{k.intent}</span>}</Td>
                <Td className="text-right tabular-nums">{k.position}</Td>
                <Td className="text-right tabular-nums">{n0(k.searchVolume)}</Td>
                <Td className="text-right tabular-nums">{k.etv == null ? "—" : `≈ ${n0(k.etv)}`}</Td>
                <Td className="text-right tabular-nums">{n0(k.difficulty)}</Td>
                <Td className="text-right tabular-nums">{k.cpc == null ? "—" : k.cpc.toFixed(2)}</Td>
                <Td className="max-w-[260px] truncate text-xs text-muted" title={k.url ?? undefined}>{k.url?.replace(/^https?:\/\//, "") ?? "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState title="No keyword data yet" description={sources.dataForSeo ? "Fetch the competitor's ranked keywords from DataForSEO (one request, up to 1,000 keywords) or import an export." : "Import an organic keywords export from Semrush or Ahrefs."} />
      )}
    </Card>
  );
}

async function Pages({ c, manager, sources, user }: { c: C; manager: boolean; sources: S; user: U }) {
  const pages = await domainPages(user, c.companyId, c.domain);
  return (
    <Card>
      <CardHeader title="Top-performing pages" description={pages[0] ? `${pages[0].provider} · ${fmtDate(pages[0].capturedAt)} · ranked by estimated organic traffic` : "Pages bringing the most organic search traffic (provider estimates)"} action={manager && sources.dataForSeo && <ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId: c.companyId, domain: c.domain, parts: ["pages"] }} label="Fetch top pages" ok="{pages} pages loaded" />} />
      {pages.length ? (
        <Table>
          <thead>
            <tr><Th>Page</Th><Th className="text-right">Est. traffic</Th><Th className="text-right">Keywords</Th><Th className="text-right">Top 3</Th><Th className="text-right">Top 10</Th></tr>
          </thead>
          <tbody>
            {pages.map((p) => (
              <tr key={p.id}>
                <Td className="max-w-[420px]"><a href={p.url} target="_blank" rel="noopener noreferrer" className="block truncate hover:text-brand-600" title={p.url}>{p.url.replace(/^https?:\/\//, "")}</a></Td>
                <Td className="text-right tabular-nums">{p.etv == null ? "—" : `≈ ${n0(p.etv)}`}</Td>
                <Td className="text-right tabular-nums">{n0(p.keywords)}</Td>
                <Td className="text-right tabular-nums">{n0(p.top3)}</Td>
                <Td className="text-right tabular-nums">{n0(p.top10)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState title="No page data yet" description={sources.dataForSeo ? "Fetch top pages from DataForSEO." : "Top pages come from an SEO data provider (DataForSEO). The Website & content tab works without one."} />
      )}
    </Card>
  );
}

async function Content({ c, user, ownDomain }: { c: C; user: U; ownDomain?: string }) {
  const [scan, mine] = await Promise.all([latestScan(user, c.companyId, c.domain), ownDomain ? latestScan(user, c.companyId, ownDomain) : null]);
  const d = (scan?.status === "COMPLETED" ? scan.data : null) as ScanData | null;
  const md = (mine?.status === "COMPLETED" ? mine.data : null) as ScanData | null;
  const row = (label: string, a: string | number | null | undefined, b?: string | number | null) => (
    <tr>
      <Td className="text-muted">{label}</Td>
      <Td className="text-right font-medium tabular-nums">{a ?? "—"}</Td>
      {ownDomain && <Td className="text-right tabular-nums text-slate-600">{b ?? "—"}</Td>}
    </tr>
  );
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Live scan of the site (sitemap + up to 20 pages, respecting robots.txt). Nothing here is estimated.</span>
        <span className="ml-auto flex gap-2">
          <ApiButton url="/api/v1/competitor-research/scan" body={{ companyId: c.companyId, domain: c.domain }} label={scan ? "Scan again" : "Scan website"} ok="Scan started — it takes about a minute" />
          {ownDomain && <ApiButton url="/api/v1/competitor-research/scan" body={{ companyId: c.companyId, domain: ownDomain }} label="Scan your site" ok="Scan of your site started" />}
        </span>
      </div>
      {(scan?.status === "RUNNING" || mine?.status === "RUNNING") && <ScanPoller />}
      {scan?.status === "RUNNING" && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Scanning {c.domain}… this page refreshes when it finishes.</p>}
      {scan?.status === "FAILED" && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Last scan failed: {scan.error}</p>}
      {!d ? (
        scan?.status !== "RUNNING" && <Card><EmptyState title="Not scanned yet" description="Scan the site to see its structure, publishing cadence, content depth, structured data and messaging themes." /></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-3">
          <Card>
            <CardHeader title="At a glance" description={`Scanned ${fmtDateTime(scan!.finishedAt ?? scan!.startedAt)}`} />
            <Table className="[&_table]:min-w-0">
              <thead><tr><Th /><Th className="text-right">{c.name}</Th>{ownDomain && <Th className="text-right">You</Th>}</tr></thead>
              <tbody>
                {row("URLs in sitemap", d.sitemap?.found ? d.sitemap.urls : "no sitemap", md ? (md.sitemap?.found ? md.sitemap.urls : "no sitemap") : null)}
                {row("Updated in last 30 days", d.sitemap?.withLastmod ? d.sitemap.updated30d : "n/a", md?.sitemap?.withLastmod ? md.sitemap.updated30d : null)}
                {row("Updated in last 90 days", d.sitemap?.withLastmod ? d.sitemap.updated90d : "n/a", md?.sitemap?.withLastmod ? md.sitemap.updated90d : null)}
                {row("Blog / content URLs", d.content?.urls, md?.content?.urls)}
                {row("Content published, 12 mo", d.content?.perMonth?.reduce((a, m) => a + m.count, 0), md?.content?.perMonth?.reduce((a, m) => a + m.count, 0))}
                {row("Avg. words (content)", d.content?.avgWordCount, md?.content?.avgWordCount)}
                {row("Avg. words (all sampled)", d.avgWordCount, md?.avgWordCount)}
                {row("Homepage words", d.homepage?.wordCount, md?.homepage?.wordCount)}
                {row("Homepage load (ms)", d.homepage?.loadMs, md?.homepage?.loadMs)}
              </tbody>
            </Table>
            {ownDomain && !md && <p className="px-5 py-3 text-xs text-muted">Scan your own site to compare side by side.</p>}
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader title="Publishing cadence" description="Content URLs (blog/news/guides…) by sitemap last-modified month — the site's own dates" />
            <div className="p-3">
              <StackedBars layout="horizontal" data={(d.content?.perMonth ?? []).map((m) => ({ name: m.month, posts: m.count }))} keys={[{ key: "posts", label: "Content URLs updated", color: "#6366f1" }]} height={220} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Site sections" description="From the sitemap" />
            <Table className="[&_table]:min-w-0">
              <thead><tr><Th>Section</Th><Th className="text-right">URLs</Th><Th className="text-right">Upd. 90 d</Th></tr></thead>
              <tbody>{(d.sections ?? []).map((s) => <tr key={s.path}><Td>{s.path}</Td><Td className="text-right tabular-nums">{s.pages}</Td><Td className="text-right tabular-nums">{s.updated90d}</Td></tr>)}</tbody>
            </Table>
          </Card>
          <Card>
            <CardHeader title="Messaging themes" description="Most frequent terms in titles and headings (brand excluded)" />
            <div className="flex flex-wrap gap-1.5 p-5">{(d.themes ?? []).map((t) => <Badge key={t.term} tone="violet">{t.term} · {t.count}</Badge>)}</div>
            <CardHeader title="Structured data" className="border-t" />
            <div className="flex flex-wrap gap-1.5 p-5">{(d.schemaTypes ?? []).length ? d.schemaTypes!.map((s) => <Badge key={s.type}>{s.type} · {s.pages}</Badge>) : <span className="text-sm text-muted">No schema.org markup found</span>}</div>
          </Card>
          <Card>
            <CardHeader title="Homepage" />
            <dl className="space-y-2 p-5 text-sm">
              <div><dt className="text-xs text-muted">Title</dt><dd>{d.homepage?.title ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted">Meta description</dt><dd className="text-slate-700">{d.homepage?.metaDescription ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted">H1</dt><dd>{d.homepage?.h1?.join(" · ") || "—"}</dd></div>
            </dl>
          </Card>
          <Card className="xl:col-span-3">
            <CardHeader title="Latest content" description="Newest content URLs by sitemap date" />
            <Table>
              <thead><tr><Th>URL</Th><Th>Last modified</Th></tr></thead>
              <tbody>{(d.content?.latest ?? []).map((u) => <tr key={u.url}><Td className="max-w-[520px] truncate"><a href={u.url} target="_blank" rel="noopener noreferrer" className="hover:text-brand-600">{u.url.replace(/^https?:\/\//, "")}</a></Td><Td>{fmtDate(u.lastmod)}</Td></tr>)}</tbody>
            </Table>
          </Card>
          <Card className="xl:col-span-3">
            <CardHeader title="Sampled pages" description="Fetched and analysed during the scan" />
            <Table>
              <thead><tr><Th>Page</Th><Th>Title</Th><Th className="text-right">Words</Th><Th>Schema</Th></tr></thead>
              <tbody>{(d.pages ?? []).map((p) => <tr key={p.url}><Td className="max-w-[300px] truncate text-xs"><a href={p.url} target="_blank" rel="noopener noreferrer" className="hover:text-brand-600">{p.url.replace(/^https?:\/\//, "")}</a></Td><Td className="max-w-[320px] truncate">{p.title ?? "—"}</Td><Td className="text-right tabular-nums">{n0(p.wordCount)}</Td><Td className="text-xs text-muted">{p.schemaTypes.join(", ") || "—"}</Td></tr>)}</tbody>
            </Table>
          </Card>
        </div>
      )}
    </>
  );
}

async function Ads({ c, manager, sources, user, sp, admin }: { c: C; manager: boolean; sources: S; user: U; sp: Record<string, string | undefined>; admin: boolean }) {
  const status = sp.status === "active" || sp.status === "inactive" ? sp.status : undefined;
  const [list, ins] = await Promise.all([listAds(user, { competitorId: c.id, companyId: c.companyId, platform: sp.platform, status, take: 60 }), adInsights(user, { competitorId: c.id, companyId: c.companyId })]);
  const canDelete = manager;
  const filter = (k: string, v?: string) => `/competitors/${c.id}${qs({ tab: "ads", platform: sp.platform, status: sp.status }, { [k]: v ?? null })}`;
  return (
    <>
      <SourcesHint dataForSeo={sources.dataForSeo} adLibrary={sources.adLibrary} admin={admin} what="ads" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <a className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline" href={adLibrarySearchUrl(c)} target="_blank" rel="noopener noreferrer">Meta Ad Library <ExternalLink className="size-3" /></a>
        <span className="text-slate-300">·</span>
        <a className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline" href={transparencyUrl(c)} target="_blank" rel="noopener noreferrer">Google Ads Transparency Center <ExternalLink className="size-3" /></a>
        <span className="ml-auto flex flex-wrap gap-2">
          {manager && (sources.adLibrary || sources.dataForSeo) && <ApiButton url={`/api/v1/competitors/${c.id}/sync-ads`} label="Sync public ads" ok="" summary="ads" />}
          <ManualAdButton competitorId={c.id} />
        </span>
      </div>
      {c.adsError && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Last sync: {c.adsError}</p>}
      <p className="mb-4 text-xs text-muted">
        Spend is not public for ordinary commercial ads and is never estimated here. Meta publishes spend and impression <b>ranges</b> only for political/issue ads, and EU reach for ads shown in the EU. Meta&apos;s API returns commercial ads only if they ran in the EU — for other markets, use the links above and record ads manually.
        {c.adsSyncedAt && <> Last synced {fmtDateTime(c.adsSyncedAt)}.</>}
      </p>
      {ins.total > 0 && (
        <div className="mb-6 grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader title="Activity" />
            <dl className="grid grid-cols-2 gap-3 p-5 text-sm">
              {ins.competitors.map((x) => (
                <div key={x.id} className="contents">
                  <dt className="text-muted">Active / total</dt><dd className="font-medium">{x.active} / {x.active + x.inactive}</dd>
                  <dt className="text-muted">Meta · Google</dt><dd className="font-medium">{x.meta} · {x.google}</dd>
                  <dt className="text-muted">Started in last 30 d</dt><dd className="font-medium">{x.new30}</dd>
                  <dt className="text-muted">Longest-running</dt><dd className="font-medium">{x.longest == null ? "—" : `${x.longest} days`}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card>
            <CardHeader title="Headline messaging" description="Most common terms in ad headlines" />
            <div className="flex flex-wrap gap-1.5 p-5">{ins.headlineTerms.length ? ins.headlineTerms.map((t) => <Badge key={t.term} tone="violet">{t.term} · {t.count}</Badge>) : <span className="text-sm text-muted">No ad text available</span>}</div>
          </Card>
          <Card>
            <CardHeader title="Copy & creative" description="Ad text terms · formats · team-tagged themes" />
            <div className="space-y-3 p-5">
              <div className="flex flex-wrap gap-1.5">{ins.copyTerms.slice(0, 12).map((t) => <Badge key={t.term}>{t.term} · {t.count}</Badge>)}</div>
              <div className="flex flex-wrap gap-1.5">{ins.formats.map((f) => <Badge key={f.key} tone="blue">{f.key} · {f.n}</Badge>)}{ins.placements.slice(0, 5).map((f) => <Badge key={f.key} tone="slate">{f.key.toLowerCase()} · {f.n}</Badge>)}</div>
              <div className="flex flex-wrap gap-1.5">{ins.themes.map((t) => <Link key={t.key} href={`/competitors/ads?companyId=${c.companyId}&theme=${encodeURIComponent(t.key)}`}><Badge tone="indigo">{t.key} · {t.n}</Badge></Link>)}</div>
            </div>
          </Card>
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        {[["All", undefined], ["Active", "active"], ["Inactive", "inactive"]].map(([l, v]) => <LinkButton key={l} size="sm" variant={status === v ? "primary" : "secondary"} href={filter("status", v)}>{l}</LinkButton>)}
        <span className="mx-1" />
        {[["All platforms", undefined], ["Meta", "META"], ["Google", "GOOGLE"]].map(([l, v]) => <LinkButton key={l} size="sm" variant={sp.platform === v ? "primary" : "secondary"} href={filter("platform", v)}>{l}</LinkButton>)}
      </div>
      {list.items.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.items.map((a) => <AdCard key={a.id} ad={a} canDelete={canDelete || a.createdById === user.id} />)}</div>
      ) : (
        <Card><EmptyState title="No ads recorded" description="Sync from the public libraries or record ads you find there." /></Card>
      )}
      {list.total > list.items.length && <p className="mt-3 text-xs text-muted">Showing {list.items.length} of {list.total} — see all in <Link className="text-brand-600 underline" href={`/competitors/ads?companyId=${c.companyId}&competitorId=${c.id}`}>Competitor Ads</Link>.</p>}
    </>
  );
}

async function Backlinks({ c, manager }: { c: C; manager: boolean }) {
  const checks = await db.backlinkCheck.findMany({ where: { companyId: c.companyId, target: c.domain }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, createdAt: true, provider: true, source: true, status: true, summary: true } });
  return (
    <Card>
      <CardHeader title={`Backlink checks for ${c.domain}`} action={<LinkButton size="sm" href={`/competitors/backlinks?companyId=${c.companyId}&target=${encodeURIComponent(c.domain)}`}>{manager ? "Check backlinks" : "Backlink checker"}</LinkButton>} />
      {checks.length ? (
        <Table>
          <thead><tr><Th>Checked</Th><Th>Source</Th><Th className="text-right">Backlinks</Th><Th className="text-right">Ref. domains</Th><Th /></tr></thead>
          <tbody>
            {checks.map((k) => {
              const s = (k.summary ?? {}) as { backlinks?: number; referringDomains?: number };
              return (
                <tr key={k.id}>
                  <Td>{fmtDateTime(k.createdAt)}</Td>
                  <Td><ProvenanceChip source={k.source} provider={k.provider} /></Td>
                  <Td className="text-right tabular-nums">{n0(s.backlinks)}</Td>
                  <Td className="text-right tabular-nums">{n0(s.referringDomains)}</Td>
                  <Td className="text-right"><Link className="text-sm text-brand-600 hover:underline" href={`/competitors/backlinks/${k.id}`}>Open</Link></Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <EmptyState title="No backlink checks yet" description="Run the backlink checker for this domain, then compare it with yours in the link gap." />
      )}
    </Card>
  );
}
