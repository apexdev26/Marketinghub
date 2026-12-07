import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getScope } from "@/lib/auth/scope";
import { ApiError } from "@/lib/errors";
import { db } from "@/lib/db";
import { getPost, EDITABLE, selfApprovalBlocked } from "@/lib/social/posts";
import { assignableUsers, scopedSocialAccounts } from "@/lib/social/accounts";
import { canAutoPublish } from "@/lib/social/publish";
import { composeMessage, engagementOf } from "@/lib/meta/mappers";
import { Avatar, Badge, Card, CardHeader, PageHeader, SourceBadge, StatusBadge } from "@/components/ui";
import { fmtDateTime } from "@/lib/utils";
import { ManualMetrics, MediaManager, PermalinkButton, PostEditor, WorkflowActions, type Perms, type PostView } from "./post-client";

export const metadata = { title: "Social post" };

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  let post: Awaited<ReturnType<typeof getPost>>;
  try {
    post = await getPost(user, id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const scope = await getScope(user);
  const manager = scope.role !== "MEMBER";
  const owner = post.createdById === user.id || post.assigneeId === user.id;
  const accRow = await db.socialAccount.findUniqueOrThrow({ where: { id: post.accountId }, select: { platform: true, integrationId: true, pageToken: true, isActive: true, source: true } });
  const connected = canAutoPublish(accRow);
  const [accounts, users] = await Promise.all([scopedSocialAccounts(user, post.companyId), assignableUsers(user)]);
  const s = post.status;
  const editable = s !== "PENDING_APPROVAL" && s !== "PUBLISHED" && s !== "PUBLISHING" && (manager || (owner && EDITABLE.includes(s)));
  const perms: Perms = {
    canEdit: editable,
    canSubmit: (manager || owner) && EDITABLE.includes(s),
    canWithdraw: (manager || owner) && s === "PENDING_APPROVAL",
    canReview: manager && s === "PENDING_APPROVAL",
    selfApprovalBlocked: manager && s === "PENDING_APPROVAL" && (await selfApprovalBlocked(user, post)),
    canPublish: manager && connected && ["APPROVED", "SCHEDULED", "FAILED"].includes(s),
    canMarkPublished: (manager || owner) && !connected && s === "APPROVED",
    canMetrics: (manager || owner) && s === "PUBLISHED" && !(accRow.source === "API" && post.externalId),
    canDelete: s !== "PUBLISHING" && (manager || (owner && EDITABLE.includes(s))),
    canAssign: manager,
  };
  const view: PostView = {
    id: post.id,
    status: s,
    accountId: post.accountId,
    title: post.title,
    caption: post.caption,
    hashtags: post.hashtags,
    link: post.link,
    scheduledAt: post.scheduledAt?.toISOString() ?? null,
    assigneeId: post.assigneeId,
    media: post.media,
    permalink: post.permalink,
    connected,
    manualAccount: accRow.source === "MANUAL",
    externalId: post.externalId,
    submittedAt: post.submittedAt ? new Date(post.submittedAt).toISOString() : null,
  };
  const accountOpts = accounts.map((a) => ({ id: a.id, name: a.name, platform: a.platform, companyId: a.companyId, companyName: a.company.name, connected: a.id === post.accountId ? connected : a.source === "API" && !!a.integrationId && a.isActive && a.platform === "FACEBOOK" }));
  const message = composeMessage(post.caption, post.hashtags);
  const engagement = engagementOf(post);

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Social media", href: "/social" }, { label: "Content calendar", href: "/social/calendar" }, { label: post.title ?? "Post" }]}
        title={post.title ?? (post.caption ? post.caption.slice(0, 60) : "Untitled post")}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={s} /> {post.company.name} · {post.account.name as string} ({String(post.account.platform).toLowerCase()}) · {connected ? "publishes through the Meta API" : "published by hand (manual account)"}
            {post.origin === "IMPORTED" && <Badge>made on the platform</Badge>}
          </span>
        }
        actions={post.permalink && <PermalinkButton href={post.permalink} />}
      />

      {post.reviewNote && s === "REJECTED" && (
        <div className="mb-4 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span><b>Changes requested{post.approver ? ` by ${post.approver.fullName}` : ""}:</b> {post.reviewNote}</span>
        </div>
      )}
      {post.publishError && s === "FAILED" && (
        <div className="mb-4 flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span><b>Publishing failed:</b> {post.publishError}</span>
        </div>
      )}
      {s === "PENDING_APPROVAL" && <p className="mb-4 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">Waiting for manager approval — the content is locked so the approver signs off exactly what will be published.</p>}

      <div className="mb-5"><WorkflowActions post={view} perms={perms} /></div>

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          {perms.canEdit ? (
            <Card>
              <CardHeader title="Content" description={["APPROVED", "SCHEDULED", "FAILED"].includes(s) ? "This post is approved — changing the caption, hashtags, link, account or media sends it back for approval. Changing only the time keeps the approval." : undefined} />
              <div className="p-5">
                <PostEditor post={view} accounts={accountOpts} users={users} perms={perms} meId={user.id} />
              </div>
            </Card>
          ) : (
            <Card>
              <CardHeader title="Content" />
              <div className="whitespace-pre-wrap p-5 text-sm">{message || <span className="text-muted">(no caption)</span>}{post.link && <p className="mt-3 break-all text-brand-600">{post.link}</p>}</div>
            </Card>
          )}
          <Card>
            <CardHeader title="Media" />
            <div className="p-5">
              <MediaManager post={view} editable={editable} />
            </div>
          </Card>
          {s === "PUBLISHED" && (
            <Card>
              <CardHeader title="Performance" description={<span className="flex items-center gap-2">{post.metricsSource ? <SourceBadge source={post.metricsSource} /> : "No numbers yet"} {post.metricsAt && `updated ${fmtDateTime(post.metricsAt)}`}</span>} />
              <div className="p-5">
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  {([["Reach", post.reach], ["Impressions", post.impressions], ["Reactions", post.reactions], ["Comments", post.comments], ["Shares", post.shares], ["Clicks", post.clicks], ["Video views", post.videoViews], ["Engagement", engagement]] as [string, number | null][]).map(([l, v]) => (
                    <div key={l} className="rounded-lg border border-line p-3">
                      <dt className="text-xs text-muted">{l}</dt>
                      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v == null ? "—" : v.toLocaleString()}</dd>
                    </div>
                  ))}
                </dl>
                {perms.canMetrics && (
                  <div className="mt-5 border-t border-line pt-4">
                    <p className="mb-3 text-xs text-muted">This account isn't connected to an API — type the numbers from the platform's insights. They are labelled “Manual entry”.</p>
                    <ManualMetrics postId={post.id} value={{ reach: post.reach, impressions: post.impressions, reactions: post.reactions, comments: post.comments, shares: post.shares, clicks: post.clicks, videoViews: post.videoViews }} />
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Preview" description="As it will appear (hashtags appended)" />
            <div className="p-5">
              <div className="rounded-xl border border-line p-4">
                <p className="mb-2 text-sm font-semibold">{post.account.name as string}</p>
                <p className="whitespace-pre-wrap text-sm">{message || <span className="text-muted">(no caption)</span>}</p>
                {post.link && <p className="mt-2 break-all text-xs text-brand-600">{post.link}</p>}
                {post.media.length > 0 && <p className="mt-2 text-xs text-muted">+ {post.media.length} {post.media[0].mimeType.startsWith("video/") ? "video" : "image(s)"}</p>}
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="Details" />
            <dl className="divide-y divide-line text-sm">
              {[
                ["Planned for", post.scheduledAt ? fmtDateTime(post.scheduledAt) : "Not scheduled"],
                ["Published", post.publishedAt ? fmtDateTime(post.publishedAt) : "—"],
                ["Created by", post.createdBy?.fullName ?? (post.origin === "IMPORTED" ? "Synced from the page" : "—")],
                ["Submitted", post.submittedAt ? fmtDateTime(post.submittedAt) : "—"],
                ["Approved", post.approvedAt ? `${fmtDateTime(post.approvedAt)}${post.approver ? ` by ${post.approver.fullName}` : ""}` : "—"],
                ["Publish attempts", String(post.publishAttempts)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 px-5 py-2.5">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-right">{v}</dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 px-5 py-2.5">
                <dt className="text-muted">Assigned to</dt>
                <dd>{post.assignee ? <span className="flex items-center gap-2"><Avatar name={post.assignee.fullName} src={post.assignee.avatarUrl} size={22} /> {post.assignee.fullName}</span> : "—"}</dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
