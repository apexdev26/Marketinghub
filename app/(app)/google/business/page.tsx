import Link from "next/link";
import { Download, MapPin, MessageSquare, Star } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getActiveCompanyId } from "@/lib/context";
import { getScope } from "@/lib/auth/scope";
import { db } from "@/lib/db";
import { pageParams } from "@/lib/api";
import { reviewDashboard } from "@/lib/google/reports";
import { listReviews } from "@/lib/google/reviews";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, Pagination, Progress, SourceBadge, Tabs, buttonClass } from "@/components/ui";
import { Kpi } from "@/components/kpi";
import { StackedBars } from "@/components/charts";
import { FilterBar, FilterSelect } from "@/components/filter-bar";
import { ProfileActions, ReviewCard, Stars } from "./reviews-client";
import { fmtDateTime, qs } from "@/lib/utils";

export const metadata = { title: "Google Business Profile" };

export default async function BusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const scope = await getScope(user);
  const companyId = await getActiveCompanyId(user);
  const tab = sp.tab === "reviews" ? "reviews" : "overview";
  const d = await reviewDashboard(user, companyId, sp.profileId);
  const isManager = can(user.role, "task.approve");
  const canManage = user.role !== "MEMBER";
  const base = "/google/business";

  if (!d.profiles.length) {
    return (
      <>
        <PageHeader title="Google Business Profile" description="Locations, profile information and review management." />
        <Card>
          <EmptyState icon={<MapPin className="size-5" />} title="No Business Profile linked" description="Connect the company's Google account and link its locations — or add a manual profile and record reviews by hand." action={canManage && <LinkButton href={`/settings/integrations/google${companyId ? `?companyId=${companyId}` : ""}`}>Set up Google</LinkButton>} />
        </Card>
      </>
    );
  }

  const tabs = [
    { key: "overview", label: "Overview", href: `${base}${qs(sp, { tab: null, page: null })}` },
    { key: "reviews", label: "Reviews", href: `${base}${qs(sp, { tab: "reviews", page: null })}`, count: d.total },
  ];

  return (
    <>
      <PageHeader
        title="Google Business Profile"
        description={sp.profileId ? d.profiles.find((p) => p.id === sp.profileId)?.name : `${d.profiles.length} location(s)${companyId ? "" : " across your companies"}`}
        actions={
          <a className={buttonClass("secondary")} href={`/api/v1/google/reviews${qs({ companyId, profileId: sp.profileId }, { format: "xlsx" })}`}>
            <Download className="size-4" /> Export reviews
          </a>
        }
      />
      <Tabs tabs={tabs} active={tab} />

      {tab === "overview" ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Total reviews" value={d.total} icon={MessageSquare} hint={d.googleTotal ? `Google reports ${d.googleTotal}` : undefined} href={`${base}?tab=reviews`} />
            <Kpi label="Average rating" value={d.average ? d.average.toFixed(2) : "—"} icon={Star} accent="amber" />
            <Kpi label="5-star reviews" value={d.fiveStar} icon={Star} accent="green" href={`${base}?tab=reviews&rating=5`} />
            <Kpi label="1-star reviews" value={d.oneStar} icon={Star} accent="red" href={`${base}?tab=reviews&rating=1`} />
            <Kpi label="Unanswered" value={d.unanswered} icon={MessageSquare} accent="violet" href={`${base}?tab=reviews&answered=no`} />
            <Kpi label="Replies awaiting approval" value={d.pendingApproval} icon={MessageSquare} accent="sky" href={`${base}?tab=reviews&pending=1`} />
          </div>
          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Monthly review growth" description="New reviews per month (last 12 months) and average rating" />
              <div className="p-4">
                <StackedBars layout="horizontal" data={d.monthly.map((m) => ({ name: m.month, reviews: m.reviews }))} keys={[{ key: "reviews", label: "Reviews", color: "#6366f1" }]} height={240} />
                <p className="mt-1 flex flex-wrap gap-3 px-2 text-[11px] text-muted">{d.monthly.map((m) => <span key={m.month}>{m.month}: {m.avg}★</span>)}</p>
              </div>
            </Card>
            <Card>
              <CardHeader title="Rating distribution" />
              <ul className="space-y-2.5 p-5 text-sm">
                {[5, 4, 3, 2, 1].map((s) => (
                  <li key={s} className="flex items-center gap-2">
                    <Stars n={s} size={12} />
                    <Progress value={d.total ? (d.byStar[s] / d.total) * 100 : 0} className="flex-1" />
                    <span className="w-8 text-right tabular-nums text-muted">{d.byStar[s]}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <Card className="mt-6">
            <CardHeader title="Locations" description="Profile information (connected profiles mirror Google; manual profiles are edited here)" />
            <ul className="divide-y divide-line">
              {d.profiles.map((p) => (
                <li key={p.id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-start">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      <Link href={`${base}?tab=reviews&profileId=${p.id}`} className="hover:text-brand-600">{p.name}</Link>
                      <SourceBadge source={p.source} />
                      {p.averageRating != null && <span className="flex items-center gap-1 text-xs font-normal"><Stars n={Math.round(p.averageRating)} size={12} /> {p.averageRating.toFixed(1)} ({p.totalReviews ?? 0})</span>}
                    </p>
                    <p className="text-xs text-muted">{p.company.name}</p>
                    <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                      <div><dt className="inline text-muted">Address: </dt><dd className="inline">{p.address ?? "—"}</dd></div>
                      <div><dt className="inline text-muted">Phone: </dt><dd className="inline">{p.phone ?? "—"}</dd></div>
                      <div><dt className="inline text-muted">Website: </dt><dd className="inline">{p.website ? <a className="text-brand-600 hover:underline" href={p.website} target="_blank" rel="noreferrer noopener">{p.website}</a> : "—"}</dd></div>
                      <div><dt className="inline text-muted">Category: </dt><dd className="inline">{[p.category, ...p.additionalCategories].filter(Boolean).join(", ") || "—"}</dd></div>
                    </dl>
                    {p.description && <p className="mt-2 line-clamp-3 text-xs text-slate-600">{p.description}</p>}
                    <p className="mt-1 text-[11px] text-muted">
                      {p.integrationId ? `Synced ${fmtDateTime(p.lastSyncedAt)}` : "Manual profile"} {p.lastError && <span className="text-rose-600">· {p.lastError}</span>}
                      {p.mapsUrl && <> · <a className="text-brand-600 hover:underline" href={p.mapsUrl} target="_blank" rel="noreferrer noopener">View on Maps</a></>}
                    </p>
                  </div>
                  <ProfileActions profile={JSON.parse(JSON.stringify(p))} canManage={canManage} />
                </li>
              ))}
            </ul>
            <p className="border-t border-line px-5 py-2 text-[11px] text-muted">Photos and posts are managed on Google directly; categories and hours are read-only here (Google is the source of truth).</p>
          </Card>
        </>
      ) : (
        <ReviewsTab sp={sp} userId={user.id} isManager={isManager} companyId={companyId} profiles={d.profiles} scopeCompanyIds={scope.all ? null : scope.companyIds} />
      )}
    </>
  );
}

async function ReviewsTab({ sp, userId, isManager, companyId, profiles, scopeCompanyIds }: { sp: Record<string, string | undefined>; userId: string; isManager: boolean; companyId?: string; profiles: { id: string; name: string; companyId: string }[]; scopeCompanyIds: string[] | null }) {
  const { page, pageSize, skip, take } = pageParams(sp, 20);
  const user = await requirePageUser();
  const { items, total } = await listReviews(user, { companyId, profileId: sp.profileId, rating: sp.rating, answered: sp.answered, assigneeId: sp.assigneeId, q: sp.q, pending: sp.pending, skip, take });
  const members = await db.user.findMany({
    where: { isActive: true, companyMemberships: { some: { companyId: companyId ? companyId : scopeCompanyIds ? { in: scopeCompanyIds } : undefined } } },
    select: { id: true, fullName: true },
    orderBy: { fullName: "asc" },
  });
  return (
    <Card>
      <FilterBar searchPlaceholder="Search review text or reviewer…" keep={["tab"]}>
        <FilterSelect name="profileId" value={sp.profileId} placeholder="All locations" options={profiles.map((p) => ({ value: p.id, label: p.name }))} />
        <FilterSelect name="rating" value={sp.rating} placeholder="Any rating" options={[{ value: "5", label: "5 ★" }, { value: "4", label: "4 ★" }, { value: "3", label: "3 ★" }, { value: "1,2", label: "1–2 ★ (negative)" }]} />
        <FilterSelect name="answered" value={sp.answered} placeholder="Answered & unanswered" options={[{ value: "no", label: "Unanswered" }, { value: "yes", label: "Answered" }]} />
        <FilterSelect name="pending" value={sp.pending} placeholder="All replies" options={[{ value: "1", label: "Awaiting approval" }]} />
        <FilterSelect name="assigneeId" value={sp.assigneeId} placeholder="Anyone" options={[{ value: "none", label: "Unassigned" }, ...members.map((m) => ({ value: m.id, label: m.fullName }))]} />
      </FilterBar>
      {items.length ? (
        <>
          <ul className="divide-y divide-line">
            {items.map((r) => (
              <ReviewCard key={r.id} r={JSON.parse(JSON.stringify(r))} members={members} userId={userId} isManager={isManager} />
            ))}
          </ul>
          <Pagination page={page} pageSize={pageSize} total={total} hrefFor={(p) => `/google/business${qs(sp, { page: p })}`} />
        </>
      ) : (
        <EmptyState icon={<MessageSquare className="size-5" />} title="No reviews match" />
      )}
    </Card>
  );
}
