import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getActiveCompanyId } from "@/lib/context";
import { assignableUsers, scopedSocialAccounts } from "@/lib/social/accounts";
import { listPosts } from "@/lib/social/posts";
import { canAutoPublish } from "@/lib/social/publish";
import { db } from "@/lib/db";
import { Avatar, Card, EmptyState, LinkButton, PageHeader, StatusBadge, Table, Tabs, Td, Th } from "@/components/ui";
import { ParamSelect } from "@/components/google/controls";
import { CalendarGrid, StatusLegend, type CalPost } from "@/components/social/calendar-grid";
import { NewPostButton } from "@/components/social/post-form";
import { fmtDateTime, qs } from "@/lib/utils";

export const metadata = { title: "Content calendar" };

const STATUS_FILTERS = [
  { key: "", label: "All" },
  { key: "DRAFT,REJECTED", label: "Drafts & changes" },
  { key: "PENDING_APPROVAL", label: "Awaiting approval" },
  { key: "APPROVED,SCHEDULED", label: "Approved & scheduled" },
  { key: "PUBLISHED", label: "Published" },
  { key: "FAILED", label: "Failed" },
];

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = await getActiveCompanyId(user);
  const accounts = await scopedSocialAccounts(user, companyId);
  const view = sp.view === "list" ? "list" : "month";
  const now = new Date();
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [y, m] = month.split("-").map(Number);
  const shift = (d: number) => {
    const t = new Date(Date.UTC(y, m - 1 + d, 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  // The grid shows up to 6 weeks in the viewer's time zone: fetch a generous window around the month.
  const from = new Date(Date.UTC(y, m - 1, 1) - 8 * 864e5);
  const to = new Date(Date.UTC(y, m, 1) + 15 * 864e5);
  const accountId = accounts.some((a) => a.id === sp.accountId) ? sp.accountId : undefined;
  const status = STATUS_FILTERS.some((f) => f.key === sp.status) ? sp.status : "";
  const mine = sp.mine === "1";

  const [posts, users, tokens] = await Promise.all([
    listPosts(user, { companyId, accountId, status: status || undefined, assigneeId: mine ? "me" : undefined, ...(view === "month" ? { from, to } : {}), take: view === "list" ? 200 : 1000 }),
    assignableUsers(user),
    db.socialAccount.findMany({ where: { id: { in: accounts.map((a) => a.id) } }, select: { id: true, platform: true, integrationId: true, pageToken: true, isActive: true, source: true } }),
  ]);
  const connected = new Set(tokens.filter((t) => canAutoPublish(t)).map((t) => t.id));
  const accountOpts = accounts.map((a) => ({ id: a.id, name: a.name, platform: a.platform, companyId: a.companyId, companyName: a.company.name, connected: connected.has(a.id) }));
  const cal: CalPost[] = posts.items.map((p) => ({ id: p.id, title: p.title, caption: p.caption, status: p.status, at: (p.publishedAt ?? p.scheduledAt ?? p.createdAt).toISOString(), platform: p.account.platform as string, accountName: p.account.name as string, assignee: p.assignee?.fullName ?? null, media: p.media.length }));
  const base = { month, view, accountId, status: status || undefined, mine: mine ? "1" : undefined };
  const monthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Social media", href: "/social" }, { label: "Content calendar" }]}
        title="Content calendar"
        description="Plan posts, assign them, get manager approval, then publish on schedule (connected Facebook Pages) or by hand (manual accounts)."
        actions={
          <>
            <ParamSelect name="accountId" value={accountId ?? ""} label="Account" options={[{ value: "", label: "All accounts" }, ...accounts.map((a) => ({ value: a.id, label: `${a.company.name} — ${a.name}` }))]} />
            <NewPostButton accounts={accountOpts} users={users} canAssign={user.role !== "MEMBER"} meId={user.id} defaultAccountId={accountId} />
          </>
        }
      />
      {!accounts.length ? (
        <Card>
          <EmptyState icon={<CalendarDays className="size-5" />} title="No social accounts yet" description="Link a Facebook Page (Settings → Integrations → Meta) or add a manual account on the Social Media page first." action={<LinkButton href="/social">Social media</LinkButton>} />
        </Card>
      ) : (
        <>
          <Tabs
            active={status ?? ""}
            tabs={STATUS_FILTERS.map((f) => ({ key: f.key, label: f.label, href: `/social/calendar${qs(base, { status: f.key || null })}` }))}
          />
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="flex rounded-lg border border-line bg-white p-0.5 text-sm shadow-sm">
              <Link href={`/social/calendar${qs(base, { view: null })}`} className={`rounded-md px-3 py-1 ${view === "month" ? "bg-brand-600 text-white" : "text-muted"}`}>Month</Link>
              <Link href={`/social/calendar${qs(base, { view: "list" })}`} className={`rounded-md px-3 py-1 ${view === "list" ? "bg-brand-600 text-white" : "text-muted"}`}>List</Link>
            </div>
            {view === "month" && (
              <div className="flex items-center gap-1">
                <Link aria-label="Previous month" href={`/social/calendar${qs(base, { month: shift(-1) })}`} className="rounded-md p-1.5 hover:bg-slate-100"><ChevronLeft className="size-4" /></Link>
                <span className="min-w-36 text-center text-sm font-semibold">{monthLabel}</span>
                <Link aria-label="Next month" href={`/social/calendar${qs(base, { month: shift(1) })}`} className="rounded-md p-1.5 hover:bg-slate-100"><ChevronRight className="size-4" /></Link>
              </div>
            )}
            <Link href={`/social/calendar${qs(base, { mine: mine ? null : "1" })}`} className={`rounded-full border px-3 py-1 text-xs ${mine ? "border-brand-300 bg-brand-50 text-brand-700" : "border-line text-muted"}`}>Assigned to me</Link>
            <span className="ml-auto"><StatusLegend /></span>
          </div>
          {view === "month" ? (
            <Card className="p-0">
              <CalendarGrid month={month} posts={cal} />
            </Card>
          ) : (
            <Card>
              {posts.items.length ? (
                <Table>
                  <thead>
                    <tr>
                      <Th>Post</Th>
                      <Th>Account</Th>
                      <Th>When</Th>
                      <Th>Status</Th>
                      <Th>Assignee</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {posts.items.map((p) => (
                      <tr key={p.id}>
                        <Td className="max-w-[340px]">
                          <Link href={`/social/posts/${p.id}`} className="block truncate font-medium hover:text-brand-600">{p.title ?? p.caption?.slice(0, 90) ?? "(no caption)"}</Link>
                          {p.media.length > 0 && <span className="text-xs text-muted">{p.media.length} media file(s)</span>}
                        </Td>
                        <Td className="text-xs">{p.company.name} — {p.account.name as string}</Td>
                        <Td className="text-xs">{p.publishedAt ? `Published ${fmtDateTime(p.publishedAt)}` : p.scheduledAt ? fmtDateTime(p.scheduledAt) : "Not scheduled"}</Td>
                        <Td><StatusBadge status={p.status} /></Td>
                        <Td>{p.assignee ? <span className="flex items-center gap-2 text-xs"><Avatar name={p.assignee.fullName} src={p.assignee.avatarUrl} size={22} /> {p.assignee.fullName}</span> : <span className="text-xs text-muted">—</span>}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              ) : (
                <p className="px-5 py-6 text-sm text-muted">No posts match these filters.</p>
              )}
            </Card>
          )}
        </>
      )}
    </>
  );
}
