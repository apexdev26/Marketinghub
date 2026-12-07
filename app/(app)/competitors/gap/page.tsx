import Link from "next/link";
import { GitCompareArrows } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { comparisonSet, gapReport } from "@/lib/competitors/compare";
import { GAP_TYPES, type GapType } from "@/lib/competitors/gap-core";
import { pickCompany, sourcesReady } from "@/lib/competitors/pages";
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { ParamSelect } from "@/components/google/controls";
import { ApiButton } from "@/components/competitors/forms";
import { ProvenanceChip, SourcesHint } from "@/components/competitors/shared";
import { GapTable } from "@/components/competitors/tables";
import { qs } from "@/lib/utils";

export const metadata = { title: "Keyword gap" };

export default async function GapPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  // Repeated params (?c=a&c=b from the checkbox form) arrive as arrays — joined into one comma list.
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v])) as Record<string, string | undefined>;
  const user = await requirePageUser();
  const { companies, companyId, manager } = await pickCompany(user, sp.companyId);
  if (!companyId) return <EmptyState title="No companies yet" />;
  const [{ own, you, competitors }, sources] = await Promise.all([comparisonSet(companyId, sp.websiteId), sourcesReady()]);
  // At most 5 are compared (the report's limit) — never show columns for competitors that weren't.
  const chosen = (sp.c ? competitors.filter((c) => sp.c!.split(",").includes(c.domain)) : competitors).slice(0, sp.c ? 5 : 3);
  const type = GAP_TYPES.some((t) => t.key === sp.type) ? (sp.type as GapType) : undefined;
  const report = you && chosen.length ? await gapReport(user, companyId, you.domain, chosen.map((c) => c.domain), { type, q: sp.q, minVolume: Number(sp.minVolume) || undefined }) : null;
  const base = { companyId, websiteId: sp.websiteId, c: sp.c, q: sp.q, minVolume: sp.minVolume };
  const missingData = report?.coverage.filter((c) => !c.keywords) ?? [];

  return (
    <>
      <PageHeader
        title="Keyword gap"
        description="Keywords your competitors rank for that you don't — and where you're behind or ahead. Based on each domain's ranked-keyword list."
        actions={
          <>
            <ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />
            {own.filter((o) => o.websiteId).length > 1 && <ParamSelect name="websiteId" value={you?.websiteId ?? ""} label="Your website" options={own.filter((o) => o.websiteId).map((o) => ({ value: o.websiteId!, label: o.name }))} />}
          </>
        }
      />
      <SourcesHint dataForSeo={sources.dataForSeo} admin={user.role === "SUPER_ADMIN"} what="seo" />
      {!you || !competitors.length ? (
        <Card>
          <EmptyState icon={<GitCompareArrows className="size-5" />} title={!you ? "Add the company's website first" : "Add competitors first"} description="The gap compares your website's ranked keywords with your competitors'." action={<Link className="text-sm text-brand-600 underline" href={`/competitors?companyId=${companyId}`}>Go to Competitors</Link>} />
        </Card>
      ) : (
        <>
          <Card className="mb-6">
            <CardHeader title="Compare" description={`${you.name} (${you.domain}) vs up to 5 competitors · ${report?.location || "provider default location"}`} />
            <form className="flex flex-col gap-3 p-5 lg:flex-row lg:items-end">
              <input type="hidden" name="companyId" value={companyId} />
              {sp.websiteId && <input type="hidden" name="websiteId" value={sp.websiteId} />}
              <fieldset className="flex flex-1 flex-wrap gap-x-4 gap-y-2">
                <legend className="mb-1 text-xs font-medium text-slate-700">Competitors</legend>
                {competitors.map((c) => (
                  <label key={c.id} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="c" value={c.domain} defaultChecked={chosen.some((x) => x.id === c.id)} /> {c.name}
                  </label>
                ))}
              </fieldset>
              <input name="q" defaultValue={sp.q} placeholder="Filter keywords…" className="h-9 rounded-lg border border-line px-3 text-sm" />
              <input name="minVolume" type="number" min={0} defaultValue={sp.minVolume} placeholder="Min. volume" className="h-9 w-32 rounded-lg border border-line px-3 text-sm" />
              <Button size="md" variant="secondary">Apply</Button>
            </form>
                      </Card>

          {report && (
            <Card className="mb-6">
              <CardHeader title="Data used" description="Each domain's latest ranked-keyword list. Refresh a domain to update it." />
              <ul className="divide-y divide-line">
                {report.coverage.map((cv) => (
                  <li key={cv.domain} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-[180px] font-medium">{cv.domain}{cv.domain === you.domain && <Badge tone="indigo" className="ml-2">you</Badge>}</span>
                    {cv.keywords ? <><span className="tabular-nums">{cv.keywords.toLocaleString()} keywords</span><ProvenanceChip source={cv.source!} provider={cv.provider} at={cv.at} /></> : <span className="text-amber-700">no keyword data</span>}
                    {manager && sources.dataForSeo && <span className="ml-auto"><ApiButton url="/api/v1/competitor-research/refresh" body={{ companyId, domain: cv.domain, parts: ["keywords"] }} label={cv.keywords ? "Refresh" : "Fetch keywords"} ok="{keywords} keywords loaded" /></span>}
                  </li>
                ))}
              </ul>
              {report.ownTruncated && <p className="border-t border-line px-5 py-2 text-xs text-amber-800">Your site ranks for {report.ownTruncated.total.toLocaleString()} keywords but only the top {report.ownTruncated.stored.toLocaleString()} by traffic are stored, so some "missing" keywords may be ones you rank for further down. Import a full export to be sure.</p>}
              {missingData.length > 0 && <p className="border-t border-line px-5 py-2 text-xs text-amber-800">Domains without data are treated as ranking for nothing{missingData.some((m) => m.domain === you.domain) ? " — including yours, so every keyword would show as missing. Fetch or import your site's keywords first." : "."}{!sources.dataForSeo && " Import an organic keywords export on each competitor's Keywords tab."}</p>}
            </Card>
          )}

          {report && (
            <Card>
              <div className="px-5 pt-4">
                <Tabs active={type ?? "all"} tabs={[{ key: "all", label: "All", count: Object.values(report.counts).reduce((a, b) => a + b, 0), href: `/competitors/gap${qs(base, { type: null })}` }, ...GAP_TYPES.map((t) => ({ key: t.key, label: t.label, count: report.counts[t.key], href: `/competitors/gap${qs(base, { type: t.key })}` }))]} />
                <p className="-mt-3 mb-3 text-xs text-muted">{type ? GAP_TYPES.find((t) => t.key === type)!.help : "Sorted by opportunity: search volume weighted by how far you are behind."} Showing {Math.min(report.total, 1000).toLocaleString()} of {report.total.toLocaleString()}.</p>
              </div>
              {report.rows.length ? (
                <GapTable rows={report.rows} competitors={chosen.map((c) => ({ domain: c.domain, name: c.name }))} companyId={companyId} websiteId={you.websiteId} canTrack />
              ) : (
                <EmptyState title="No keywords in this view" />
              )}
            </Card>
          )}
        </>
      )}
    </>
  );
}
