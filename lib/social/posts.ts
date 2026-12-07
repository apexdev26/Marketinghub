import "server-only";
import type { PostStatus, Prisma, SocialAccount, SocialPost } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope, type Scope } from "@/lib/auth/scope";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { companyReviewers, notify } from "@/lib/services/notifications";
import { storage } from "@/lib/storage";
import { MetaError } from "@/lib/meta/oauth";
import { canAutoPublish, deleteRemote, mediaProblem, PUBLISHERS, type PublishResult } from "./publish";

export const EDITABLE: PostStatus[] = ["DRAFT", "REJECTED"];
const POST_STATUSES: PostStatus[] = ["DRAFT", "PENDING_APPROVAL", "REJECTED", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "FAILED"];
const APPROVED_LIKE: PostStatus[] = ["APPROVED", "SCHEDULED", "FAILED"];

export type PostInput = {
  accountId?: string;
  title?: string | null;
  caption?: string | null;
  hashtags?: string[];
  link?: string | null;
  scheduledAt?: Date | null;
  assigneeId?: string | null;
};

const include = {
  account: { select: { id: true, name: true, platform: true, companyId: true, integrationId: true, pageToken: true, isActive: true, source: true, url: true, pictureUrl: true } },
  company: { select: { id: true, name: true } },
  createdBy: { select: { id: true, fullName: true, avatarUrl: true } },
  assignee: { select: { id: true, fullName: true, avatarUrl: true } },
  approver: { select: { id: true, fullName: true } },
  media: { orderBy: { position: "asc" as const }, select: { id: true, fileName: true, mimeType: true, size: true, position: true } },
} satisfies Prisma.SocialPostInclude;

/** Strip secrets before anything leaves the service. */
function publicPost<T extends { account: { pageToken?: string | null } & Record<string, unknown> }>(p: T) {
  const { pageToken, ...account } = p.account;
  return { ...p, account: { ...account, connected: !!pageToken && !!account.integrationId && !!account.isActive } };
}

export type PostFilters = { companyId?: string; accountId?: string; status?: string; assigneeId?: string; from?: Date; to?: Date; q?: string; origin?: string; take?: number; skip?: number };

/** Posts visible to the user: every post of the companies in scope (members see their company's calendar). */
export async function listPosts(user: SessionUser, f: PostFilters) {
  const scope = await getScope(user);
  const and: Prisma.SocialPostWhereInput[] = [{ company: { archivedAt: null } }, scope.all ? {} : { companyId: { in: scope.companyIds } }];
  if (f.companyId) and.push({ companyId: f.companyId });
  if (f.accountId) and.push({ accountId: f.accountId });
  const statuses = f.status?.split(",").filter((s) => (POST_STATUSES as string[]).includes(s));
  if (statuses?.length) and.push({ status: { in: statuses as PostStatus[] } });
  if (f.assigneeId) and.push({ assigneeId: f.assigneeId === "me" ? user.id : f.assigneeId === "none" ? null : f.assigneeId });
  if (f.origin) and.push({ origin: f.origin });
  if (f.q) {
    const q = f.q.replace(/\u0000/g, "");
    and.push({ OR: [{ caption: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }] });
  }
  if (f.from || f.to) {
    // Calendar placement: published time, else planned time, else (unscheduled drafts) creation time.
    const range = { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) };
    and.push({ OR: [{ publishedAt: range }, { publishedAt: null, scheduledAt: range }, { publishedAt: null, scheduledAt: null, createdAt: range }] });
  }
  const where = { AND: and };
  const [items, total] = await Promise.all([
    db.socialPost.findMany({ where, include, orderBy: [{ scheduledAt: { sort: "asc", nulls: "last" } }, { publishedAt: "desc" }, { createdAt: "desc" }], take: f.take ?? 500, skip: f.skip }),
    db.socialPost.count({ where }),
  ]);
  return { items: items.map(publicPost), total };
}

async function loadPost(user: SessionUser, id: string) {
  const p = await db.socialPost.findUnique({ where: { id }, include: { account: true, media: { orderBy: { position: "asc" } } } });
  if (!p) throw notFound("Post");
  const scope = await getScope(user);
  assertCompany(scope, p.companyId);
  return { p, scope };
}

export async function getPost(user: SessionUser, id: string) {
  const { p } = await loadPost(user, id);
  const full = await db.socialPost.findUniqueOrThrow({ where: { id: p.id }, include });
  return publicPost(full);
}

const isManager = (scope: Scope, companyId: string) => scope.role !== "MEMBER" && (scope.all || scope.companyIds.includes(companyId));
const isOwner = (p: Pick<SocialPost, "createdById" | "assigneeId">, userId: string) => p.createdById === userId || p.assigneeId === userId;

async function scopedAccount(scope: Scope, accountId: string) {
  const acc = await db.socialAccount.findUnique({ where: { id: accountId } });
  if (!acc) throw badRequest("Choose a social account");
  assertCompany(scope, acc.companyId);
  return acc;
}

async function validAssignee(companyId: string, assigneeId: string) {
  const ok = await db.user.findFirst({ where: { id: assigneeId, isActive: true, OR: [{ role: "SUPER_ADMIN" }, { managedCompanies: { some: { id: companyId } } }, { companyMemberships: { some: { companyId } } }] } });
  if (!ok) throw badRequest("Assignee must be an active member of the company");
}

const tags = (h?: string[]) => [...new Set((h ?? []).map((t) => t.trim().replace(/^#+/, "")).filter(Boolean))].slice(0, 30);

export async function createPost(user: SessionUser, input: PostInput & { accountId: string }) {
  const scope = await getScope(user);
  const acc = await scopedAccount(scope, input.accountId);
  let assigneeId = input.assigneeId ?? null;
  if (scope.role === "MEMBER") {
    if (assigneeId && assigneeId !== user.id) throw forbidden("Team members can only assign posts to themselves");
    assigneeId = user.id;
  } else if (assigneeId) await validAssignee(acc.companyId, assigneeId);
  const post = await db.socialPost.create({
    data: { accountId: acc.id, companyId: acc.companyId, title: input.title ?? null, caption: input.caption ?? null, hashtags: tags(input.hashtags), link: input.link ?? null, scheduledAt: input.scheduledAt ?? null, createdById: user.id, assigneeId },
  });
  if (assigneeId && assigneeId !== user.id) await notify([assigneeId], { type: "TASK_ASSIGNED", title: `Social post assigned to you: ${post.title ?? acc.name}`, link: `/social/posts/${post.id}`, companyId: acc.companyId });
  await audit({ userId: user.id, action: "social.post_create", entityType: "SocialPost", entityId: post.id, companyId: acc.companyId, summary: `Drafted a post for ${acc.name}` });
  return { id: post.id };
}

/**
 * Edit rules:
 *  - while PENDING_APPROVAL the content is frozen (the approver approves exactly what they read) — withdraw first;
 *  - members edit only their own (created/assigned) DRAFT or REJECTED posts;
 *  - managers may edit any unpublished post; changing the content of an approved post sends it back to DRAFT.
 */
export async function updatePost(user: SessionUser, id: string, input: PostInput) {
  const { p, scope } = await loadPost(user, id);
  const manager = isManager(scope, p.companyId);
  if (p.status === "PENDING_APPROVAL") throw badRequest("This post is waiting for approval and can't be changed. Withdraw it first, or ask a manager to request changes.");
  if (p.status === "PUBLISHED" || p.status === "PUBLISHING") throw badRequest("Published posts can't be edited here");
  if (!manager) {
    if (!isOwner(p, user.id)) throw forbidden("You can only edit posts you created or are assigned to");
    if (!EDITABLE.includes(p.status)) throw forbidden("Approved posts can only be changed by a manager");
    if (input.assigneeId !== undefined && input.assigneeId !== p.assigneeId && input.assigneeId !== user.id) throw forbidden("Team members can only assign posts to themselves");
  }
  const data: Prisma.SocialPostUncheckedUpdateInput = {};
  let contentChanged = false;
  if (input.accountId && input.accountId !== p.accountId) {
    const acc = await scopedAccount(scope, input.accountId);
    if (acc.companyId !== p.companyId) throw badRequest("A post can't be moved to another company's account");
    data.accountId = acc.id;
    contentChanged = true;
  }
  for (const k of ["title", "caption", "link"] as const) {
    if (input[k] !== undefined && (input[k] ?? null) !== p[k]) {
      data[k] = input[k] ?? null;
      // The title is internal, except on video posts where it is published as the video title.
      if (k !== "title" || p.media.some((m) => m.mimeType.startsWith("video/"))) contentChanged = true;
    }
  }
  if (input.hashtags !== undefined) {
    const h = tags(input.hashtags);
    if (h.join(" ") !== p.hashtags.join(" ")) {
      data.hashtags = h;
      contentChanged = true;
    }
  }
  if (input.assigneeId !== undefined && input.assigneeId !== p.assigneeId) {
    if (input.assigneeId) await validAssignee(p.companyId, input.assigneeId);
    data.assigneeId = input.assigneeId;
  }
  const scheduledAt = input.scheduledAt !== undefined ? input.scheduledAt : p.scheduledAt;
  if (input.scheduledAt !== undefined) data.scheduledAt = input.scheduledAt;
  if (contentChanged && APPROVED_LIKE.includes(p.status)) {
    Object.assign(data, { status: "DRAFT", approverId: null, approvedAt: null, publishError: null });
  } else if (APPROVED_LIKE.includes(p.status) && input.scheduledAt !== undefined) {
    // An attempt that may have gone live must be checked by a person (Retry asks them to), not re-queued silently.
    if (p.status === "FAILED" && p.publishError && /Check the page/.test(p.publishError) && canAutoPublish(p.account)) throw badRequest("The last publishing attempt may have gone through. Check the page first, then use “Retry publishing” (or edit the content).");
    data.status = nextApprovedStatus(p.account, scheduledAt);
    if (data.status === "SCHEDULED") data.publishError = null;
  }
  // Conditional on the status we read, so an edit can't overwrite a publish (or review) that happened meanwhile.
  const w = await db.socialPost.updateMany({ where: { id, status: p.status }, data });
  if (!w.count) throw badRequest("This post changed while you were editing (it may be publishing) — reload and try again");
  if (data.assigneeId && data.assigneeId !== user.id) await notify([data.assigneeId as string], { type: "TASK_ASSIGNED", title: `Social post assigned to you: ${p.title ?? "post"}`, link: `/social/posts/${id}`, companyId: p.companyId });
  await audit({ userId: user.id, action: "social.post_update", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: data.status === "DRAFT" && contentChanged && APPROVED_LIKE.includes(p.status) ? "Edited an approved post — approval reset" : "Edited post" });
  return { ok: true, status: (data.status as PostStatus | undefined) ?? p.status };
}

/** Status after approval: scheduled for the publisher when the account is connected and the time is in the future. */
function nextApprovedStatus(acc: SocialAccount, scheduledAt: Date | null): PostStatus {
  return canAutoPublish(acc) && scheduledAt && scheduledAt.getTime() > Date.now() ? "SCHEDULED" : "APPROVED";
}

function assertPublishable(p: SocialPost & { media: { mimeType: string }[] }) {
  if (!p.caption?.trim() && !p.media.length && !p.link) throw badRequest("Add a caption, link or media before submitting");
  const problem = mediaProblem(p.media);
  if (problem) throw badRequest(problem);
}

export async function submitPost(user: SessionUser, id: string) {
  const { p, scope } = await loadPost(user, id);
  if (!isManager(scope, p.companyId) && !isOwner(p, user.id)) throw forbidden("You can only submit posts you created or are assigned to");
  if (!EDITABLE.includes(p.status)) throw badRequest("Only drafts (or posts with requested changes) can be submitted");
  assertPublishable(p);
  await db.socialPost.update({ where: { id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date(), reviewNote: null } });
  await notify(await companyReviewers(p.companyId), { type: "POST_SUBMITTED", title: `Post waiting for approval: ${p.title ?? p.account.name}`, body: p.caption?.slice(0, 140) ?? undefined, link: `/social/posts/${id}`, companyId: p.companyId }, user.id);
  await audit({ userId: user.id, action: "social.post_submit", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: "Submitted post for approval" });
  return { ok: true };
}

export async function withdrawPost(user: SessionUser, id: string) {
  const { p, scope } = await loadPost(user, id);
  if (!isManager(scope, p.companyId) && !isOwner(p, user.id)) throw forbidden();
  if (p.status !== "PENDING_APPROVAL") throw badRequest("Only posts waiting for approval can be withdrawn");
  await db.socialPost.update({ where: { id }, data: { status: "DRAFT" } });
  await audit({ userId: user.id, action: "social.post_withdraw", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: "Withdrew post from approval" });
  return { ok: true };
}

/**
 * Four-eyes rule: a manager can't approve a post they wrote or are assigned to while another reviewer exists for the
 * company. Super Admins (and a company's only reviewer) may, and the audit log records it as a self-approval.
 */
export async function selfApprovalBlocked(user: Pick<SessionUser, "id" | "role">, p: Pick<SocialPost, "createdById" | "assigneeId" | "companyId">) {
  if (user.role === "SUPER_ADMIN" || !isOwner(p, user.id)) return false;
  return (await companyReviewers(p.companyId)).some((r) => !!r && r !== user.id);
}

export async function reviewPost(user: SessionUser, id: string, decision: "approve" | "reject", note?: string | null, seenSubmittedAt?: Date) {
  const { p, scope } = await loadPost(user, id);
  assertManages(scope, p.companyId);
  if (p.status !== "PENDING_APPROVAL") throw badRequest("This post isn't waiting for approval");
  // The reviewer decides on the submission they read: a withdraw-edit-resubmit since the page loaded is refused.
  const stale = () => badRequest("This post was changed and resubmitted since you opened it — reload the page and review it again");
  if (seenSubmittedAt && p.submittedAt?.getTime() !== seenSubmittedAt.getTime()) throw stale();
  const guard = { id, status: "PENDING_APPROVAL" as const, submittedAt: p.submittedAt };
  const self = isOwner(p, user.id);
  if (decision === "reject") {
    if (!note?.trim()) throw badRequest("Explain what needs to change");
    const r = await db.socialPost.updateMany({ where: guard, data: { status: "REJECTED", reviewNote: note.trim(), approverId: user.id } });
    if (!r.count) throw stale();
    await notify([p.createdById, p.assigneeId], { type: "POST_REJECTED", title: `Changes requested: ${p.title ?? p.account.name}`, body: note.trim().slice(0, 200), link: `/social/posts/${id}`, companyId: p.companyId }, user.id);
  } else {
    if (await selfApprovalBlocked(user, p)) throw forbidden("You wrote or are assigned to this post — another manager needs to approve it");
    assertPublishable(p);
    const status = nextApprovedStatus(p.account, p.scheduledAt);
    const r = await db.socialPost.updateMany({ where: guard, data: { status, approverId: user.id, approvedAt: new Date(), reviewNote: note?.trim() || null, publishError: null } });
    if (!r.count) throw stale();
    const pastTime = status === "APPROVED" && canAutoPublish(p.account) && p.scheduledAt && p.scheduledAt.getTime() <= Date.now();
    await notify([p.createdById, p.assigneeId], { type: "POST_APPROVED", title: `Post approved${status === "SCHEDULED" ? " and scheduled" : ""}: ${p.title ?? p.account.name}`, body: pastTime ? "Its planned time has passed, so it wasn't scheduled — set a new time or publish it now." : undefined, link: `/social/posts/${id}`, companyId: p.companyId }, user.id);
  }
  await audit({ userId: user.id, action: `social.post_${decision}`, entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: decision === "approve" ? (self ? "Approved post (self-approval)" : "Approved post") : `Requested changes: ${note}` });
  return { ok: true };
}

/**
 * Publish an approved post now through the platform API. The status flip to PUBLISHING is an atomic claim, so a
 * double click, two managers or the scheduler can never post it twice.
 */
export async function publishPost(postId: string, actorId: string | null) {
  const claim = await db.socialPost.updateMany({ where: { id: postId, status: { in: ["APPROVED", "SCHEDULED", "FAILED"] } }, data: { status: "PUBLISHING", publishAttempts: { increment: 1 } } });
  if (!claim.count) throw badRequest("This post isn't approved for publishing (or is already being published)");
  const p = await db.socialPost.findUniqueOrThrow({ where: { id: postId }, include: { account: true, media: { orderBy: { position: "asc" } } } });
  const publisher = PUBLISHERS[p.account.platform];
  let r: PublishResult;
  try {
    if (!publisher || !canAutoPublish(p.account)) throw new PublishRejected("This account isn't connected for API publishing — publish it on the platform and record it as published");
    r = await publisher(p.account, p, p.media);
  } catch (e) {
    // A definite rejection (the platform answered with an error) is safe to retry. Anything else — timeout, network
    // drop — may have gone live, so the message tells people to check the page first.
    const definite = e instanceof PublishRejected || e instanceof MetaError;
    const msg = (definite ? (e as Error).message : `${UNCERTAIN} (${(e as Error).message})`).slice(0, 500);
    await db.socialPost.update({ where: { id: postId }, data: { status: "FAILED", publishError: msg } });
    await bestEffort(async () => {
      await notify([p.approverId, p.createdById, p.assigneeId, ...(await companyReviewers(p.companyId)).slice(0, 1)], { type: "POST_FAILED", title: `Publishing failed: ${p.title ?? p.account.name}`, body: msg.slice(0, 200), link: `/social/posts/${postId}`, companyId: p.companyId });
      await audit({ userId: actorId, action: "social.post_publish_failed", entityType: "SocialPost", entityId: postId, companyId: p.companyId, summary: `Publishing failed: ${msg}` });
    });
    throw badRequest(`Publishing failed: ${msg}`);
  }
  // The post is live: record it before anything else can fail, so it is never marked FAILED (and re-posted).
  await db.socialPost.update({ where: { id: postId }, data: { status: "PUBLISHED", externalId: r.externalId, permalink: r.permalink, publishedAt: new Date(), publishError: null } });
  await bestEffort(async () => {
    await notify([p.createdById, p.assigneeId, p.approverId], { type: "POST_PUBLISHED", title: `Published on ${p.account.name}: ${p.title ?? p.caption?.slice(0, 60) ?? "post"}`, link: `/social/posts/${postId}`, companyId: p.companyId }, actorId ?? undefined);
    await audit({ userId: actorId, action: "social.post_publish", entityType: "SocialPost", entityId: postId, companyId: p.companyId, summary: `Published to ${p.account.name} (${r.externalId})` });
  });
  return { ok: true, externalId: r.externalId, permalink: r.permalink };
}

const MISSED_AFTER = Number(process.env.SOCIAL_MISSED_AFTER_HOURS ?? 6) * 3_600_000;
const UNCERTAIN ="No answer from the platform — the post may have been published. Check the page before retrying";
class PublishRejected extends Error {}
async function bestEffort(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    console.error("[social] post-publish bookkeeping failed:", (e as Error).message);
  }
}

export async function publishNow(user: SessionUser, id: string) {
  const { p, scope } = await loadPost(user, id);
  assertManages(scope, p.companyId);
  // Checked before the claim, so a manual account's approved post stays APPROVED (it is recorded by hand instead).
  if (!canAutoPublish(p.account)) throw badRequest("This account isn't connected for API publishing — publish it on the platform, then use “Record as published”");
  return publishPost(id, user.id);
}

/** Back from SCHEDULED to APPROVED (keeps the approval; nothing is posted). */
export async function unschedulePost(user: SessionUser, id: string) {
  const { p, scope } = await loadPost(user, id);
  assertManages(scope, p.companyId);
  if (p.status !== "SCHEDULED") throw badRequest("This post isn't scheduled");
  const w = await db.socialPost.updateMany({ where: { id, status: "SCHEDULED" }, data: { status: "APPROVED", scheduledAt: null } });
  if (!w.count) throw badRequest("This post is already being published");
  await audit({ userId: user.id, action: "social.post_unschedule", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: "Removed post from the schedule" });
  return { ok: true };
}

/** Manual accounts (or platforms without API publishing): record that an approved post went live. */
export async function markPublished(user: SessionUser, id: string, input: { permalink?: string | null; publishedAt?: Date | null }) {
  const { p, scope } = await loadPost(user, id);
  if (!isManager(scope, p.companyId) && !isOwner(p, user.id)) throw forbidden();
  if (canAutoPublish(p.account)) throw badRequest("This account is connected — use “Publish now” so the post is created through the API");
  if (p.status !== "APPROVED") throw badRequest(p.status === "PENDING_APPROVAL" || EDITABLE.includes(p.status) ? "The post needs manager approval before it is published" : "Only approved posts can be recorded as published");
  const publishedAt = input.publishedAt ?? new Date();
  if (publishedAt.getTime() > Date.now() + 5 * 60_000) throw badRequest("The publish time can't be in the future");
  await db.socialPost.update({ where: { id }, data: { status: "PUBLISHED", publishedAt, permalink: input.permalink ?? null } });
  await audit({ userId: user.id, action: "social.post_mark_published", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: `Recorded as published manually${input.permalink ? `: ${input.permalink}` : ""}` });
  return { ok: true };
}

/** Manual performance numbers for posts on manual accounts (labelled "Manual entry"). API posts are synced instead. */
export async function setManualMetrics(user: SessionUser, id: string, m: Partial<Record<"reach" | "impressions" | "reactions" | "comments" | "shares" | "clicks" | "videoViews", number | null>>) {
  const { p, scope } = await loadPost(user, id);
  if (!isManager(scope, p.companyId) && !isOwner(p, user.id)) throw forbidden();
  if (p.status !== "PUBLISHED") throw badRequest("Performance can only be recorded for published posts");
  if (p.account.source === "API" && p.externalId) throw badRequest("This post's performance is synced from the platform API");
  await db.socialPost.update({ where: { id }, data: { ...m, metricsAt: new Date(), metricsSource: "MANUAL" } });
  await audit({ userId: user.id, action: "social.post_metrics", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: "Recorded post performance manually" });
  return { ok: true };
}

/**
 * Delete: drafts by their owner; any unpublished post by a manager. Published posts are only removed from
 * MarketingHub by a manager — with `remote` they are first deleted on the page through the API.
 */
export async function deletePost(user: SessionUser, id: string, remote = false) {
  const { p, scope } = await loadPost(user, id);
  const manager = isManager(scope, p.companyId);
  if (p.status === "PUBLISHING") throw badRequest("This post is being published right now");
  if (!manager && !(isOwner(p, user.id) && EDITABLE.includes(p.status))) throw forbidden("Only a manager can delete this post");
  if (p.status === "PUBLISHED" && remote) {
    if (!p.externalId || !canAutoPublish(p.account)) throw badRequest("This post can't be removed from the platform through the API");
    await deleteRemote(p.account, p.externalId);
  }
  await db.socialPost.delete({ where: { id } });
  for (const m of p.media) await storage().remove(m.key);
  await audit({ userId: user.id, action: "social.post_delete", entityType: "SocialPost", entityId: id, companyId: p.companyId, summary: p.status === "PUBLISHED" ? (remote ? `Deleted published post from ${p.account.name} and MarketingHub` : "Removed published post from MarketingHub (still live on the platform)") : "Deleted post" });
  return { ok: true };
}

// ───────────── media ─────────────

export async function assertCanEditMedia(user: SessionUser, id: string) {
  const { p, scope } = await loadPost(user, id);
  const manager = isManager(scope, p.companyId);
  if (p.status === "PENDING_APPROVAL") throw badRequest("This post is waiting for approval and can't be changed. Withdraw it first.");
  if (p.status === "PUBLISHED" || p.status === "PUBLISHING") throw badRequest("Published posts can't be changed");
  if (!manager && (!isOwner(p, user.id) || !EDITABLE.includes(p.status))) throw forbidden("You can only change media on your own drafts");
  return p;
}

/** Media changed on an approved post → approval is reset. */
async function resetApprovalIfNeeded(p: SocialPost, userId: string) {
  if (!APPROVED_LIKE.includes(p.status)) return;
  await db.socialPost.update({ where: { id: p.id }, data: { status: "DRAFT", approverId: null, approvedAt: null } });
  await audit({ userId, action: "social.post_update", entityType: "SocialPost", entityId: p.id, companyId: p.companyId, summary: "Changed media on an approved post — approval reset" });
}

export async function addMedia(user: SessionUser, id: string, file: { key: string; fileName: string; mimeType: string; size: number }) {
  const p = await assertCanEditMedia(user, id);
  // Row lock + re-count, so parallel uploads can't get past the 10-photo / one-video rule.
  const m = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "SocialPost" WHERE id = ${id} FOR UPDATE`;
    const current = await tx.socialMedia.findMany({ where: { postId: id }, select: { mimeType: true } });
    const problem = mediaProblem([...current, file]);
    if (problem) throw badRequest(problem);
    return tx.socialMedia.create({ data: { postId: id, ...file, position: current.length, uploadedById: user.id } });
  });
  await resetApprovalIfNeeded(p, user.id);
  return { id: m.id };
}

export async function removeMedia(user: SessionUser, mediaId: string) {
  const m = await db.socialMedia.findUnique({ where: { id: mediaId } });
  if (!m) throw notFound("Media");
  const p = await assertCanEditMedia(user, m.postId);
  await db.socialMedia.delete({ where: { id: mediaId } });
  await storage().remove(m.key);
  await resetApprovalIfNeeded(p, user.id);
  return { ok: true };
}

export async function mediaFile(user: SessionUser, mediaId: string) {
  const m = await db.socialMedia.findUnique({ where: { id: mediaId }, include: { post: { select: { companyId: true } } } });
  if (!m) throw notFound("Media");
  assertCompany(await getScope(user), m.post.companyId);
  return { meta: m, data: await storage().get(m.key) };
}

// ───────────── scheduler ─────────────

/** Publish due SCHEDULED posts; posts stuck in PUBLISHING (crash mid-publish) are failed for a human to check — never retried blindly. */
export async function publishDue(now = new Date()) {
  const stuck = await db.socialPost.updateMany({ where: { status: "PUBLISHING", updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) } }, data: { status: "FAILED", publishError: "Publishing was interrupted. Check the page before retrying, so the post isn't duplicated." } });
  // Posts more than MISSED_AFTER late (scheduler or connection down) are not sent out of context — e.g. a
  // "Black Friday" post a week later. They go back to APPROVED for a person to reschedule or publish.
  const missed = await db.socialPost.findMany({ where: { status: "SCHEDULED", scheduledAt: { lt: new Date(now.getTime() - MISSED_AFTER) } }, select: { id: true, companyId: true, title: true, createdById: true, assigneeId: true, approverId: true } });
  for (const m of missed) {
    const w = await db.socialPost.updateMany({ where: { id: m.id, status: "SCHEDULED" }, data: { status: "APPROVED", publishError: `Missed its scheduled time by more than ${MISSED_AFTER / 3_600_000} hours, so it wasn't published automatically. Set a new time or publish it now.` } });
    if (w.count) await bestEffort(() => notify([m.approverId, m.createdById, m.assigneeId], { type: "POST_FAILED", title: `Scheduled post not published (missed its time): ${m.title ?? "post"}`, link: `/social/posts/${m.id}`, companyId: m.companyId }));
  }
  const due = await db.socialPost.findMany({
    // Archived clients' posts never go out. (A disconnected page is still attempted, so it fails with a clear message.)
    where: { status: "SCHEDULED", scheduledAt: { lte: now }, company: { archivedAt: null } },
    select: { id: true },
    take: 100,
    orderBy: { scheduledAt: "asc" },
  });
  let published = 0;
  let failed = 0;
  for (const d of due) {
    try {
      await publishPost(d.id, null);
      published++;
    } catch {
      failed++;
    }
  }
  return { due: due.length, published, failed, interrupted: stuck.count, missed: missed.length };
}
