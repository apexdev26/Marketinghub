import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { ApiError } from "@/lib/errors";
import { getCheck } from "@/lib/competitors/backlinks";
import { Badge, Card, CardHeader, LinkButton, PageHeader, Pagination, Table, Td, Th } from "@/components/ui";
import { Donut, StackedBars } from "@/components/charts";
import { n0, ProvenanceChip } from "@/components/competitors/shared";
import { fmtDate, fmtDateTime, qs } from "@/lib/utils";

export const metadata = { title: "Backlink check" };

type Summary = { backlinks?: number | null; referringDomains?: number | null; referringDomainsNofollow?: number | null; referringIps?: number | null; brokenBacklinks?: number | null; rank?: number | null; spamScore?: number | null; linkAttributes?: Record<string, number> | null; linkTypes?: Record<string, number> | null; linksFetched?: number; linksTotal?: number | null; domainsFetched?: number; domainsTotal?: number | null; fromImport?: boolean };
type Anchor = { anchor: string; backlinks: number | null; referringDomains: number | null };

export default async function CheckPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await requirePageUser();
  const page = Math.max(1, Number(sp.page) || 1);
  let r: Awaited<ReturnType<typeof getCheck>>;
  try {
    r = await getCheck(user, id, { q: sp.q, follow: sp.follow === "dofollow" || sp.follow === "nofollow" ? sp.follow : undefined, state: sp.state === "new" || sp.state === "lost" || sp.state === "live" ? sp.state : undefined, domain: sp.domain, take: 50, skip: (page - 1) * 50 });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const { check, breakdown } = r;
  const s = (check.summary ?? {}) as Summary;
  const anchors = ((check.anchors ?? []) as Anchor[]).slice(0, 12);
  const base = { q: sp.q, follow: sp.follow, state: sp.state, domain: sp.domain };
  const f = (k: string, v?: string) => `/competitors/backlinks/${id}${qs(base, { [k]: v ?? null, page: null })}`;
  const cards: [string, number | null | undefined, string?][] = [
    ["Backlinks", s.backlinks],
    ["Referring domains", s.referringDomains],
    ["Nofollow-only domains", s.referringDomainsNofollow],
    ["Referring IPs", s.referringIps],
    ["Broken backlinks", s.brokenBacklinks],
    ["Rank (0–1000)", s.rank, "DataForSEO's link-based authority score"],
    ["Spam score", s.spamScore, "DataForSEO backlink spam score"],
  ];

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Backlink checker", href: `/competitors/backlinks?companyId=${check.companyId}` }, { label: check.company.name }]}
        title={check.target}
        description={<span className="flex flex-wrap items-center gap-2"><ProvenanceChip source={check.source} provider={check.provider} at={check.createdAt} /> {check.targetType === "url" ? "exact URL" : "whole domain incl. subdomains"} · checked {fmtDateTime(check.createdAt)} by {check.createdBy?.fullName ?? "—"}</span>}
        actions={<LinkButton size="sm" variant="secondary" href={`/competitors/backlinks?companyId=${check.companyId}&target=${encodeURIComponent(check.target)}`}>Check again</LinkButton>}
      />
      {check.truncated && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">The provider reports {n0(s.linksTotal)} links and {n0(s.domainsTotal)} referring domains; the strongest {n0(s.linksFetched)} links and {n0(s.domainsFetched)} domains were fetched. Totals above are the provider&apos;s full counts; lists and the follow/new/lost breakdown cover what was fetched.</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {cards.filter(([, v]) => !s.fromImport || v != null).map(([label, v, hint]) => (
          <div key={label} className="rounded-xl border border-line bg-white p-4 shadow-card" title={hint}>
            <p className="truncate text-xs font-medium text-muted">{label}</p>
            <p className="mt-1 text-xl font-semibold tracking-tight">{n0(v)}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Follow vs nofollow" description="Links fetched in this check" />
          <div className="p-3">
            <Donut data={[{ name: "Dofollow", value: breakdown.dofollow, color: "#10b981" }, { name: "Nofollow / ugc / sponsored", value: breakdown.nofollow, color: "#f59e0b" }, ...(breakdown.unknownFollow ? [{ name: "Not reported", value: breakdown.unknownFollow, color: "#cbd5e1" }] : [])]} />
          </div>
          <p className="border-t border-line px-5 py-2 text-xs text-muted">New: {breakdown.new} · Lost: {breakdown.lost} (as flagged by the source)</p>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Anchor text distribution" description="Top anchors by backlinks" />
          <div className="p-3">
            <StackedBars data={anchors.map((a) => ({ name: (a.anchor || "(empty / image)").slice(0, 28), backlinks: a.backlinks ?? 0 }))} keys={[{ key: "backlinks", label: "Backlinks", color: "#6366f1" }]} height={Math.max(180, anchors.length * 28 + 50)} />
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Backlinks" description={`${r.total.toLocaleString()} matching links`} />
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 text-xs">
          {[["All", undefined], ["Live", "live"], ["New", "new"], ["Lost", "lost"]].map(([l, v]) => <LinkButton key={l} size="sm" variant={sp.state === v ? "primary" : "secondary"} href={f("state", v)}>{l}</LinkButton>)}
          <span className="mx-1" />
          {[["Any", undefined], ["Dofollow", "dofollow"], ["Nofollow", "nofollow"]].map(([l, v]) => <LinkButton key={l} size="sm" variant={sp.follow === v ? "primary" : "secondary"} href={f("follow", v)}>{l}</LinkButton>)}
          {sp.domain && <LinkButton size="sm" variant="secondary" href={f("domain")}>✕ {sp.domain}</LinkButton>}
          <form className="ml-auto">
            {Object.entries(base).filter(([k, v]) => v && k !== "q").map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <input name="q" defaultValue={sp.q} placeholder="Search URL or anchor…" className="h-8 rounded-lg border border-line px-3 text-sm" />
          </form>
        </div>
        <Table>
          <thead>
            <tr><Th>Linking page</Th><Th>Anchor</Th><Th>Type</Th><Th className="text-right">Domain rank</Th><Th>First seen</Th><Th>Last seen</Th></tr>
          </thead>
          <tbody>
            {r.links.map((l) => (
              <tr key={l.id}>
                <Td className="max-w-[360px]">
                  <a href={l.urlFrom} target="_blank" rel="noopener noreferrer nofollow" className="block truncate text-sm hover:text-brand-600" title={l.urlFrom}>{l.urlFrom.replace(/^https?:\/\//, "")}</a>
                  <span className="block truncate text-[11px] text-muted" title={l.urlTo}>→ {l.urlTo.replace(/^https?:\/\//, "") || "—"}</span>
                </Td>
                <Td className="max-w-[200px] truncate text-sm" title={l.anchor ?? undefined}>{l.anchor || <span className="text-muted">—</span>}</Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    {l.dofollow === true ? <Badge tone="green">dofollow</Badge> : l.dofollow === false ? <Badge tone="amber">{l.rel.find((x) => /ugc|sponsored/.test(x)) ?? "nofollow"}</Badge> : <Badge>unknown</Badge>}
                    {l.isNew && <Badge tone="blue">new</Badge>}
                    {l.isLost && <Badge tone="red">lost</Badge>}
                    {l.itemType && l.itemType !== "anchor" && <Badge>{l.itemType}</Badge>}
                  </span>
                </Td>
                <Td className="text-right tabular-nums">{n0(l.domainFromRank)}</Td>
                <Td className="whitespace-nowrap text-xs">{l.firstSeen ? fmtDate(l.firstSeen) : "—"}</Td>
                <Td className="whitespace-nowrap text-xs">{l.lastSeen ? fmtDate(l.lastSeen) : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <Pagination page={page} pageSize={50} total={r.total} hrefFor={(p) => `/competitors/backlinks/${id}${qs(base, { page: String(p) })}`} />
      </Card>

      <Card className="mt-6">
        <CardHeader title="Referring domains" description="Strongest first (fetched set)" />
        <Table>
          <thead>
            <tr><Th>Domain</Th><Th className="text-right">Backlinks</Th><Th className="text-right">Dofollow</Th><Th className="text-right">Rank</Th><Th>First seen</Th><Th>Lost</Th></tr>
          </thead>
          <tbody>
            {r.domains.map((d) => (
              <tr key={d.id}>
                <Td><a className="font-medium hover:text-brand-600" href={f("domain", d.domain)}>{d.domain}</a></Td>
                <Td className="text-right tabular-nums">{n0(d.backlinks)}</Td>
                <Td className="text-right tabular-nums">{n0(d.dofollow)}</Td>
                <Td className="text-right tabular-nums">{n0(d.rank)}</Td>
                <Td className="text-xs">{d.firstSeen ? fmtDate(d.firstSeen) : "—"}</Td>
                <Td className="text-xs">{d.lostDate ? <span className="text-rose-600">{fmtDate(d.lostDate)}</span> : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
