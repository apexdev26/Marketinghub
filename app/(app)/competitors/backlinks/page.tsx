import Link from "next/link";
import { requirePageUser } from "@/lib/auth/session";
import { ApiError } from "@/lib/errors";
import { linkGap, listChecks } from "@/lib/competitors/backlinks";
import { comparisonSet } from "@/lib/competitors/compare";
import { pickCompany, sourcesReady } from "@/lib/competitors/pages";
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { CsvImportButton } from "@/components/manual/csv-import";
import { BacklinkCheckForm } from "@/components/competitors/forms";
import { n0, ProvenanceChip, SourcesHint } from "@/components/competitors/shared";
import { LinkGapTable } from "@/components/competitors/tables";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Backlink checker" };

export default async function BacklinksCheckerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v])) as Record<string, string | undefined>;
  const user = await requirePageUser();
  const { companies, companyId, manager } = await pickCompany(user, sp.companyId);
  if (!companyId) return <EmptyState title="No companies yet" />;
  const [checks, sources, set] = await Promise.all([listChecks(user, companyId), sourcesReady(), comparisonSet(companyId, sp.websiteId)]);
  const company = companies.find((c) => c.id === companyId)!;

  // Link gap: our latest check vs competitors' latest checks.
  const chosen = (sp.c ? set.competitors.filter((c) => sp.c!.split(",").includes(c.domain)) : set.competitors).slice(0, 5); // link gap compares up to 5
  let gap: Awaited<ReturnType<typeof linkGap>> | null = null;
  let gapError: string | null = null;
  if (set.you && chosen.length) {
    try {
      gap = await linkGap(user, companyId, set.you.domain, chosen.map((c) => c.domain));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      gapError = e.message;
    }
  }

  return (
    <>
      <PageHeader title="Backlink checker" description="Backlinks, referring domains, anchors, follow/nofollow and new/lost links for any domain or URL — from your SEO data provider or an imported export. Nothing is estimated." />
      <SourcesHint dataForSeo={sources.dataForSeo} admin={user.role === "SUPER_ADMIN"} what="backlinks" />
      <Card className="mb-6">
        <CardHeader
          title="Check a domain or URL"
          description={manager ? "Each check is one set of provider requests (summary, up to 1,000 links, 1,000 referring domains, 100 anchors)." : "Running a check uses provider credits, so it needs a manager. You can import an export instead."}
          action={
            <CsvImportButton
              url={`/api/v1/backlink-checks/import?companyId=${companyId}&target=${encodeURIComponent(sp.target ?? set.you?.domain ?? "")}&tool=Ahrefs%2FSemrush`}
              title="Import a backlink export"
              label="Import export"
              help={<>A backlinks export from Ahrefs, Semrush, Majestic or Search Console for <b>{sp.target ?? set.you?.domain ?? "the domain in the box"}</b> (set the domain in the box first to change it). Required: <code>Referring page URL</code> (or <code>Source URL</code>). Optional: <code>Target URL</code>, <code>Anchor</code>, <code>Nofollow</code>/<code>Link type</code>, <code>Domain rating</code>, <code>First seen</code>, <code>Last seen</code>, <code>Lost</code>. Saved as manual data labelled with the tool.</>}
            />
          }
        />
        <div className="p-5">
          <BacklinkCheckForm companies={companies} defaultCompanyId={companyId} defaultTarget={sp.target} canRun={manager && sources.dataForSeo} />
        </div>
      </Card>

      <Card className="mb-6">
        <CardHeader title={`Link gap — ${company.name}`} description="Domains that link to your competitors but not to you (from each site's latest check). Turn them into outreach prospects." />
        {!set.you ? (
          <p className="px-5 py-4 text-sm text-muted">Add the company&apos;s website first.</p>
        ) : !set.competitors.length ? (
          <p className="px-5 py-4 text-sm text-muted">Add <Link className="text-brand-600 underline" href={`/competitors?companyId=${companyId}`}>competitors</Link> first.</p>
        ) : (
          <>
            <form className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-line px-5 py-3">
              <input type="hidden" name="companyId" value={companyId} />
              <span className="text-xs font-medium text-slate-700">Competitors:</span>
              {set.competitors.map((c) => (
                <label key={c.id} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" name="c" value={c.domain} defaultChecked={chosen.some((x) => x.id === c.id)} /> {c.name}
                </label>
              ))}
              <Button size="sm" variant="secondary">Apply</Button>
            </form>
            {gapError ? (
              <p className="px-5 py-4 text-sm text-amber-800">{gapError}.</p>
            ) : gap ? (
              <>
                <p className="px-5 py-2 text-xs text-muted">
                  You: checked {fmtDateTime(gap.ours.createdAt)} ({gap.ours.provider}) · {gap.competitors.map((c) => `${c.domain}: ${fmtDateTime(c.checkedAt)}`).join(" · ")}
                  {gap.truncated && " · Some checks hit the 1,000-row limit, so the gap covers the strongest domains only."}
                </p>
                {gap.rows.length ? <LinkGapTable rows={gap.rows} companyId={companyId} websiteId={set.you.websiteId} canAdd /> : <EmptyState title="No gap found" description="Every domain linking to these competitors already links to you (in the data fetched)." />}
              </>
            ) : null}
          </>
        )}
      </Card>

      <Card>
        <CardHeader title="Previous checks" />
        {checks.length ? (
          <Table>
            <thead>
              <tr><Th>Target</Th><Th>Source</Th><Th className="text-right">Backlinks</Th><Th className="text-right">Ref. domains</Th><Th>Checked</Th><Th /></tr>
            </thead>
            <tbody>
              {checks.map((k) => {
                const s = (k.summary ?? {}) as { backlinks?: number; referringDomains?: number };
                return (
                  <tr key={k.id}>
                    <Td className="max-w-[320px]">
                      <span className="block truncate font-medium">{k.target}</span>
                      <span className="text-xs text-muted">{k.targetType === "url" ? "exact URL" : "whole domain"} · by {k.createdBy?.fullName ?? "—"}</span>
                    </Td>
                    <Td><ProvenanceChip source={k.source} provider={k.provider} />{k.status === "FAILED" && <Badge tone="red" className="ml-1">failed</Badge>}</Td>
                    <Td className="text-right tabular-nums">{n0(s.backlinks)}</Td>
                    <Td className="text-right tabular-nums">{n0(s.referringDomains)}</Td>
                    <Td className="whitespace-nowrap text-xs">{fmtDateTime(k.createdAt)}</Td>
                    <Td className="text-right">{k.status === "COMPLETED" ? <Link className="text-sm text-brand-600 hover:underline" href={`/competitors/backlinks/${k.id}`}>Open</Link> : <span className="text-xs text-rose-600" title={k.error ?? undefined}>{k.error?.slice(0, 60)}</span>}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="No checks yet" />
        )}
      </Card>
    </>
  );
}
