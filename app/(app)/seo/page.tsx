import Link from "next/link";
import { Gauge, KeyRound, Link2, MapPin, PenLine, ScanSearch, TrendingUp, Unlink } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getActiveCompanyId } from "@/lib/context";
import { seoOverview } from "@/lib/seo/actions";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Progress } from "@/components/ui";
import { Kpi } from "@/components/kpi";
import { StackedBars } from "@/components/charts";
import { ScoreBadge } from "@/components/seo/score-badge";
import { db } from "@/lib/db";
import { fmtDateTime, humanize } from "@/lib/utils";

export const metadata = { title: "SEO workspace" };

const MODULES = [
  { href: "/seo/pages", label: "On-page SEO", icon: ScanSearch, desc: "Page inventory, checklists, live analysis, PageSpeed" },
  { href: "/seo/keywords", label: "Keywords", icon: KeyRound, desc: "Research, mapping, rank tracking" },
  { href: "/seo/backlinks", label: "Backlinks", icon: Link2, desc: "Link building pipeline & verification" },
  { href: "/seo/guest-posts", label: "Guest posts", icon: PenLine, desc: "Outreach, publication, client reports" },
  { href: "/seo/citations", label: "Citations", icon: MapPin, desc: "Directories & NAP consistency" },
  { href: "/seo/audits", label: "Audits", icon: Gauge, desc: "Technical crawls & monitoring" },
];

export default async function SeoOverview() {
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const [o, company] = await Promise.all([seoOverview(user, companyId), companyId ? db.company.findUnique({ where: { id: companyId }, select: { name: true } }) : null]);
  const pipeline = ["PROSPECT_IDENTIFIED", "OUTREACH_PENDING", "OUTREACH_SENT", "NEGOTIATION", "CONTENT_SUBMITTED", "PUBLISHED", "VERIFIED"].map((s) => ({ name: humanize(s), count: o.backlinks.byStatus[s] ?? 0 }));

  return (
    <>
      <PageHeader title="SEO workspace" description={company ? `${company.name} — use the top-bar company selector to switch.` : "All your companies. Pick a company in the top bar to focus."} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {MODULES.map((m) => (
          <Link key={m.href} href={m.href} className="group rounded-xl border border-line bg-white p-4 shadow-card transition-shadow hover:shadow-md">
            <m.icon className="mb-2 size-5 text-brand-600" />
            <p className="text-sm font-semibold group-hover:text-brand-700">{m.label}</p>
            <p className="mt-0.5 text-xs text-muted">{m.desc}</p>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Live backlinks" value={o.backlinks.live} icon={Link2} accent="green" hint={`${o.backlinks.verified} verified`} href="/seo/backlinks?status=PUBLISHED,VERIFIED" />
        <Kpi label="New links (30 days)" value={o.backlinks.last30} icon={TrendingUp} accent="indigo" />
        <Kpi label="Lost links" value={o.backlinks.lost} icon={Unlink} accent="red" href="/seo/backlinks?view=lost" />
        <Kpi label="Guest posts published" value={o.guestPosts.published} icon={PenLine} accent="violet" hint={`Spend ${o.guestPosts.cost.toLocaleString()}`} href="/seo/guest-posts" />
        <Kpi label="Citations live" value={`${o.citations.live}/${o.citations.total}`} icon={MapPin} accent="sky" href="/seo/citations" />
        <Kpi label="Keywords in top 10" value={`${o.keywords.top10}/${o.keywords.total}`} icon={KeyRound} accent="amber" hint={`${o.keywords.top3} in top 3`} href="/seo/keywords?view=top10" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Link building pipeline" description={`${o.backlinks.inProgress} in outreach · ${o.backlinks.total} total records`} />
          <div className="p-4">
            <StackedBars data={pipeline} keys={[{ key: "count", label: "Backlinks", color: "#6366f1" }]} height={260} />
          </div>
        </Card>
        <Card>
          <CardHeader title="On-page progress" />
          <div className="p-5">
            <p className="mb-2 text-sm">
              <b>{o.pages.done}</b> of {o.pages.total} pages completed
            </p>
            <Progress value={o.pages.total ? (o.pages.done / o.pages.total) * 100 : 0} className="h-2" />
            <Link href="/seo/pages" className="mt-4 inline-block text-xs font-medium text-brand-600">
              Open page inventory →
            </Link>
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader title="Latest audits" action={<Link href="/seo/audits" className="text-xs font-medium text-brand-600">All audits</Link>} />
          {o.latestAudits.length ? (
            <ul className="divide-y divide-line">
              {o.latestAudits.map((a) => (
                <li key={a.id}>
                  <Link href={`/seo/audits/${a.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                    <ScoreBadge score={a.score} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{a.website.url.replace(/^https?:\/\//, "")}</span>
                      <span className="text-xs text-muted">{a.website.company.name} · {fmtDateTime(a.startedAt)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Gauge className="size-5" />} title="No audits yet" />
          )}
        </Card>
        <Card>
          <CardHeader title="Top referring domains" description="Live (published/verified) links" />
          {o.refDomains.length ? (
            <ul className="divide-y divide-line text-sm">
              {o.refDomains.map((r) => (
                <li key={r.domain} className="flex justify-between px-5 py-2">
                  <Link href={`/seo/backlinks?refDomain=${encodeURIComponent(r.domain)}`} className="truncate hover:text-brand-600">{r.domain}</Link>
                  <span className="font-medium">{r.links}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No live backlinks yet.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Anchor text distribution" />
          {o.anchors.length ? (
            <ul className="space-y-2 p-5 text-sm">
              {o.anchors.map((a) => {
                const max = o.anchors[0].links;
                return (
                  <li key={a.anchor}>
                    <div className="flex justify-between text-xs">
                      <span className="truncate">{a.anchor}</span>
                      <span className="text-muted">{a.links}</span>
                    </div>
                    <Progress value={(a.links / max) * 100} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No anchors recorded yet.</p>
          )}
          <p className="border-t border-line px-5 py-2 text-[11px] text-muted">
            Based on links your team recorded/verified. <Badge>Competitor backlinks: Phase 5</Badge>
          </p>
        </Card>
      </div>
    </>
  );
}
