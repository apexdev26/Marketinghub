import Link from "next/link";
import { Library } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { adInsights, listAds } from "@/lib/competitors/ads";
import { pickCompany, sourcesReady } from "@/lib/competitors/pages";
import { Badge, Button, Card, CardHeader, EmptyState, LinkButton, PageHeader, Pagination, Table, Td, Th } from "@/components/ui";
import { ParamSelect } from "@/components/google/controls";
import { AdCard, SourcesHint } from "@/components/competitors/shared";
import { qs } from "@/lib/utils";

export const metadata = { title: "Competitor ads" };

export default async function CompetitorAdsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const { companies, companyId, manager } = await pickCompany(user, sp.companyId);
  if (!companyId) return <EmptyState title="No companies yet" />;
  const page = Math.max(1, Number(sp.page) || 1);
  const status = sp.status === "active" || sp.status === "inactive" ? sp.status : undefined;
  const [competitors, list, ins, sources] = await Promise.all([
    db.competitor.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    listAds(user, { companyId, competitorId: sp.competitorId || undefined, platform: sp.platform, status, theme: sp.theme, q: sp.q, take: 30, skip: (page - 1) * 30 }),
    adInsights(user, { companyId, competitorId: sp.competitorId || undefined }),
    sourcesReady(),
  ]);
  const base = { companyId, competitorId: sp.competitorId, platform: sp.platform, status: sp.status, theme: sp.theme, q: sp.q };
  const f = (k: string, v?: string) => `/competitors/ads${qs(base, { [k]: v ?? null, page: null })}`;

  return (
    <>
      <PageHeader
        title="Competitor ads"
        description="Public ads from the Meta Ad Library and Google Ads Transparency Center, plus ads your team recorded. Spend isn't public for ordinary commercial ads and is never estimated."
        actions={
          <>
            <ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />
            <ParamSelect name="competitorId" value={sp.competitorId ?? ""} label="Competitor" options={[{ value: "", label: "All competitors" }, ...competitors.map((c) => ({ value: c.id, label: c.name }))]} />
          </>
        }
      />
      <SourcesHint dataForSeo={sources.dataForSeo} adLibrary={sources.adLibrary} admin={user.role === "SUPER_ADMIN"} what="ads" />
      {!competitors.length ? (
        <Card>
          <EmptyState icon={<Library className="size-5" />} title="No competitors yet" action={<LinkButton href={`/competitors?companyId=${companyId}`}>Add competitors</LinkButton>} />
        </Card>
      ) : (
        <>
          {ins.total > 0 && (
            <div className="mb-6 grid gap-4 xl:grid-cols-3">
              <Card className="xl:col-span-1">
                <CardHeader title="Who is advertising" />
                <Table className="[&_table]:min-w-0">
                  <thead><tr><Th>Competitor</Th><Th className="text-right">Active</Th><Th className="text-right">Total</Th><Th className="text-right">New 30 d</Th></tr></thead>
                  <tbody>
                    {ins.competitors.sort((a, b) => b.active - a.active).map((c) => (
                      <tr key={c.id}>
                        <Td><Link href={f("competitorId", c.id)} className="font-medium hover:text-brand-600">{c.name}</Link><span className="block text-[11px] text-muted">Meta {c.meta} · Google {c.google}</span></Td>
                        <Td className="text-right tabular-nums">{c.active}</Td>
                        <Td className="text-right tabular-nums">{c.active + c.inactive}</Td>
                        <Td className="text-right tabular-nums">{c.new30}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
              <Card>
                <CardHeader title="Messaging" description={`Common terms across ${ins.withText} ads with text (brand names excluded)`} />
                <div className="space-y-3 p-5">
                  <div className="flex flex-wrap gap-1.5">{ins.headlineTerms.map((t) => <Link key={t.term} href={f("q", t.term)}><Badge tone="violet">{t.term} · {t.count}</Badge></Link>)}</div>
                  <div className="flex flex-wrap gap-1.5">{ins.copyTerms.slice(0, 14).map((t) => <Link key={t.term} href={f("q", t.term)}><Badge>{t.term} · {t.count}</Badge></Link>)}</div>
                </div>
              </Card>
              <Card>
                <CardHeader title="Creative & themes" description="Formats, placements and team-tagged themes" />
                <div className="space-y-3 p-5">
                  <div className="flex flex-wrap gap-1.5">{ins.formats.map((x) => <Badge key={x.key} tone="blue">{x.key} · {x.n}</Badge>)}{ins.placements.map((x) => <Badge key={x.key}>{x.key.toLowerCase()} · {x.n}</Badge>)}</div>
                  <div className="flex flex-wrap gap-1.5">{ins.themes.length ? ins.themes.map((x) => <Link key={x.key} href={f("theme", x.key)}><Badge tone="indigo">{x.key} · {x.n}</Badge></Link>) : <span className="text-xs text-muted">Tag ads with themes (price, financing, urgency…) to track messaging over time.</span>}</div>
                </div>
              </Card>
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center gap-2">
            {[["All", undefined], ["Active", "active"], ["Inactive", "inactive"]].map(([l, v]) => <LinkButton key={l} size="sm" variant={status === v ? "primary" : "secondary"} href={f("status", v)}>{l}</LinkButton>)}
            <span className="mx-1" />
            {[["All platforms", undefined], ["Meta", "META"], ["Google", "GOOGLE"]].map(([l, v]) => <LinkButton key={l} size="sm" variant={sp.platform === v ? "primary" : "secondary"} href={f("platform", v)}>{l}</LinkButton>)}
            {sp.theme && <LinkButton size="sm" variant="secondary" href={f("theme")}>✕ theme: {sp.theme}</LinkButton>}
            <form className="ml-auto flex gap-2">
              {Object.entries(base).filter(([k, v]) => v && k !== "q").map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <input name="q" defaultValue={sp.q} placeholder="Search ad text, landing page…" className="h-8 w-56 rounded-lg border border-line px-3 text-sm" />
              <Button size="sm" variant="secondary">Search</Button>
            </form>
          </div>

          {list.items.length ? (
            <>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.items.map((a) => <AdCard key={a.id} ad={a} canDelete={manager || a.createdById === user.id} />)}</div>
              <Pagination page={page} pageSize={30} total={list.total} hrefFor={(p) => `/competitors/ads${qs(base, { page: String(p) })}`} />
            </>
          ) : (
            <Card>
              <EmptyState title="No ads found" description="Open a competitor's Ads tab to sync from the public libraries or record ads by hand." />
            </Card>
          )}
        </>
      )}
    </>
  );
}
