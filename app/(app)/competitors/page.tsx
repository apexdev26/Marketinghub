import Link from "next/link";
import { Swords } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { competitorDashboard } from "@/lib/competitors/compare";
import { pickCompany, sourcesReady } from "@/lib/competitors/pages";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { MultiLine, ParamSelect } from "@/components/google/controls";
import { StackedBars } from "@/components/charts";
import { ApiButton, CompetitorFormButton } from "@/components/competitors/forms";
import { n0, ProvenanceChip, SourcesHint } from "@/components/competitors/shared";
import { fmtDate } from "@/lib/utils";

export const metadata = { title: "Competitors" };

const COLORS = ["#6366f1", "#f97316", "#10b981", "#ef4444", "#0ea5e9", "#a855f7", "#eab308", "#14b8a6"];

export default async function CompetitorsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const { companies, companyId, manager } = await pickCompany(user, sp.companyId);
  if (!companyId) return <EmptyState icon={<Swords className="size-5" />} title="No companies yet" />;
  const [d, sources, websites] = await Promise.all([competitorDashboard(user, companyId, sp.websiteId), sourcesReady(), db.website.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true } })]);
  const comps = d.rows.filter((r) => r.kind === "competitor");
  const chart = (key: "organicTraffic" | "referringDomains" | "organicKeywords") => d.rows.filter((r) => r.snapshot?.[key] != null).map((r) => ({ name: r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name, value: Math.round(r.snapshot![key] as number) }));
  const histDomains = [...new Set(d.history.filter((h) => h.organicTraffic != null).map((h) => h.domain))];
  const histDates = [...new Set(d.history.filter((h) => h.organicTraffic != null).map((h) => h.date.toISOString().slice(0, 10)))].sort();
  const trend = histDates.map((date) => ({ date: date.slice(5), ...Object.fromEntries(histDomains.map((dom) => [dom, d.history.find((h) => h.domain === dom && h.date.toISOString().slice(0, 10) === date)?.organicTraffic ?? null])) }));
  const nameOf = (dom: string) => d.rows.find((r) => r.domain === dom)?.name ?? dom;

  return (
    <>
      <PageHeader
        title="Competitors"
        description="Your site next to its competitors — organic visibility, links, content and public ads. Third-party traffic figures are provider estimates."
        actions={
          <>
            <ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />
            {d.own.length > 1 && <ParamSelect name="websiteId" value={d.you?.websiteId ?? ""} label="Website" options={d.own.filter((o) => o.websiteId).map((o) => ({ value: o.websiteId!, label: o.name }))} />}
            {manager && <CompetitorFormButton companyId={companyId} websites={websites} />}
          </>
        }
      />
      <SourcesHint dataForSeo={sources.dataForSeo} admin={user.role === "SUPER_ADMIN"} what="seo" />
      {!d.you && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">This company has no website yet — add one on the company page to compare against.</p>}

      {!comps.length ? (
        <Card>
          <EmptyState icon={<Swords className="size-5" />} title="No competitors yet" description={manager ? "Add the competitors you want to track. You can then pull their organic data, scan their sites and research their public ads." : "A manager can add competitors for this company."} action={manager && <CompetitorFormButton companyId={companyId} websites={websites} />} />
        </Card>
      ) : (
        <>
          <Card className="mb-6">
            <CardHeader title="Side by side" description={`Organic data for ${d.location || "the provider's default location (United States)"} · latest numbers per site`} />
            <Table>
              <thead>
                <tr>
                  <Th>Site</Th>
                  <Th className="text-right">Organic keywords</Th>
                  <Th className="text-right">Top 10</Th>
                  <Th className="text-right">Est. traffic / mo</Th>
                  <Th className="text-right">Ref. domains</Th>
                  <Th className="text-right">Backlinks</Th>
                  <Th className="text-right">Authority</Th>
                  <Th className="text-right">Content</Th>
                  <Th className="text-right">Ads (active)</Th>
                  {manager && <Th />}
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.domain} className={r.kind === "you" ? "bg-brand-50/40" : ""}>
                    <Td className="max-w-[240px]">
                      {r.id ? <Link href={`/competitors/${r.id}`} className="font-medium hover:text-brand-600">{r.name}</Link> : <span className="font-medium">{r.name} <Badge tone="indigo">you</Badge></span>}
                      <span className="block truncate text-xs text-muted">{r.domain}</span>
                      {r.snapshot ? <ProvenanceChip source={r.snapshot.source} provider={r.snapshot.provider} at={r.snapshot.date} /> : <span className="text-[10px] text-muted">no metrics yet</span>}
                    </Td>
                    <Td className="text-right tabular-nums">{n0(r.snapshot?.organicKeywords)}</Td>
                    <Td className="text-right tabular-nums">{n0(r.snapshot?.organicTop10)}</Td>
                    <Td className="text-right tabular-nums">{r.snapshot?.organicTraffic != null ? <span title="Provider estimate — not measured traffic">≈ {n0(r.snapshot.organicTraffic)} <Badge tone="amber">est.</Badge></span> : "—"}</Td>
                    <Td className="text-right tabular-nums">{n0(r.snapshot?.referringDomains)}</Td>
                    <Td className="text-right tabular-nums">{n0(r.snapshot?.backlinks)}</Td>
                    <Td className="text-right tabular-nums" title={r.snapshot?.rankScale ?? undefined}>{n0(r.snapshot?.domainRank)}{r.snapshot?.rankScale && <span className="block text-[10px] text-muted">{r.snapshot.rankScale}</span>}</Td>
                    <Td className="text-right text-xs tabular-nums">{r.scan ? <span title={`Scanned ${fmtDate(r.scan.at)}`}>{n0(r.scan.pages)} URLs{r.scan.posts12m != null && <span className="block text-muted">{r.scan.posts12m} posts/12 mo</span>}</span> : <span className="text-muted">not scanned</span>}</Td>
                    <Td className="text-right tabular-nums">{r.ads ? (r.ads.total ? `${r.ads.active} / ${r.ads.total}` : "—") : ""}</Td>
                    {manager && <Td className="text-right">{(sources.dataForSeo || sources.ahrefs || sources.semrush) && <ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId, domain: r.domain, parts: ["overview"], ...(sources.dataForSeo ? {} : { provider: sources.ahrefs ? "ahrefs" : "semrush" }) }} label="Refresh" ok="Metrics refreshed" />}</Td>}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <div className="mb-6 grid gap-6 xl:grid-cols-3">
            {(["organicTraffic", "referringDomains", "organicKeywords"] as const).map((k) => (
              <Card key={k}>
                <CardHeader title={k === "organicTraffic" ? "Estimated organic traffic" : k === "referringDomains" ? "Referring domains" : "Organic keywords"} description={k === "organicTraffic" ? "Provider estimate per month — not measured visits" : "Latest snapshot per site"} />
                <div className="p-3">
                  <StackedBars data={chart(k)} keys={[{ key: "value", label: k === "organicTraffic" ? "Est. visits" : k === "referringDomains" ? "Domains" : "Keywords", color: k === "organicTraffic" ? "#f59e0b" : "#6366f1" }]} height={Math.max(160, chart(k).length * 34 + 60)} />
                </div>
              </Card>
            ))}
          </div>

          {trend.length > 1 && (
            <Card className="mb-6">
              <CardHeader title="Estimated organic traffic over time" description="From each refresh's snapshot (provider estimates)" />
              <div className="p-4">
                <MultiLine data={trend} lines={histDomains.map((dom, i) => ({ key: dom, label: nameOf(dom), color: COLORS[i % COLORS.length] }))} />
              </div>
            </Card>
          )}

          <Card className="mb-6">
            <CardHeader title="Ranking analysis — your tracked keywords" description="Competitors' positions are captured from the Google results of your own rank checks (Keywords → Check ranks), latest check each. Your position is your keyword's current position, which may be from a newer check or a manual entry. Only checked keywords are included." action={<LinkButton size="sm" variant="secondary" href={`/competitors/gap?companyId=${companyId}`}>Keyword gap</LinkButton>} />
            {d.rankings.checked ? (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Site</Th>
                      <Th className="text-right">Ranking (top 100)</Th>
                      <Th className="text-right">Top 3</Th>
                      <Th className="text-right">Top 10</Th>
                      <Th className="text-right">Avg. position</Th>
                      <Th className="text-right">Ahead of you</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.rankings.summary.map((s) => (
                      <tr key={s.id ?? "you"} className={s.id ? "" : "bg-brand-50/40"}>
                        <Td className="font-medium">{s.name}</Td>
                        <Td className="text-right tabular-nums">{s.ranked} / {d.rankings.checked}</Td>
                        <Td className="text-right tabular-nums">{s.top3}</Td>
                        <Td className="text-right tabular-nums">{s.top10}</Td>
                        <Td className="text-right tabular-nums">{s.avg ?? "—"}</Td>
                        <Td className="text-right tabular-nums">{s.aheadOfYou ?? "—"}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <details className="border-t border-line">
                  <summary className="cursor-pointer px-5 py-3 text-xs font-medium text-brand-700">Per keyword ({d.rankings.keywords.length})</summary>
                  <Table>
                    <thead>
                      <tr>
                        <Th>Keyword</Th>
                        <Th className="text-right">You</Th>
                        {comps.map((c) => <Th key={c.id} className="text-right">{c.name}</Th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {d.rankings.keywords.slice(0, 200).map((k) => (
                        <tr key={k.id}>
                          <Td>{k.keyword}{k.searchVolume != null && <span className="ml-2 text-[11px] text-muted">{n0(k.searchVolume)}/mo</span>}</Td>
                          <Td className="text-right tabular-nums">{k.you ?? "—"}</Td>
                          {comps.map((c) => <Td key={c.id} className={`text-right tabular-nums ${k.competitors[c.id!] != null && (k.you == null || k.competitors[c.id!]! < k.you) ? "font-medium text-rose-600" : ""}`}>{k.competitors[c.id!] ?? "—"}</Td>)}
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </details>
              </>
            ) : (
              <p className="px-5 py-6 text-sm text-muted">No competitor positions yet. Run <Link className="text-brand-600 underline" href={`/seo/keywords?companyId=${companyId}`}>rank checks</Link> on tracked keywords — competitors&apos; positions are captured from the same results at no extra cost.</p>
            )}
          </Card>
        </>
      )}
    </>
  );
}
