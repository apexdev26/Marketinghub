import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { companyReviewers, notify } from "@/lib/services/notifications";
import { gbpReply, gbpUpdateDescription } from "./clients";
import { mapGbpLocation } from "./mappers";

export type ReviewFilters = { companyId?: string; profileId?: string; rating?: string; answered?: string; assigneeId?: string; q?: string; pending?: string; skip?: number; take?: number };

export async function listReviews(user: SessionUser, f: ReviewFilters) {
  const scope = await getScope(user);
  const and: Prisma.ReviewWhereInput[] = [{ profile: { company: { archivedAt: null }, ...(scope.all ? {} : { companyId: { in: scope.companyIds } }) } }];
  if (f.companyId) and.push({ profile: { companyId: f.companyId } });
  if (f.profileId) and.push({ profileId: f.profileId });
  const ratings = f.rating?.split(",").map(Number).filter((n) => n >= 1 && n <= 5);
  if (ratings?.length) and.push({ rating: { in: ratings } });
  if (f.answered === "no") and.push({ replyText: null, responses: { none: { status: "PUBLISHED" } } });
  if (f.answered === "yes") and.push({ OR: [{ replyText: { not: null } }, { responses: { some: { status: "PUBLISHED" } } }] });
  if (f.assigneeId) and.push({ assigneeId: f.assigneeId === "none" ? null : f.assigneeId });
  if (f.pending === "1") and.push({ responses: { some: { status: "PENDING_APPROVAL" } } });
  if (f.q) and.push({ OR: [{ content: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }, { reviewerName: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }] });
  const where = { AND: and };
  const [items, total] = await Promise.all([
    db.review.findMany({
      where,
      orderBy: { reviewedAt: "desc" },
      skip: f.skip,
      take: f.take,
      include: {
        profile: { select: { id: true, name: true, companyId: true, externalId: true, integrationId: true, company: { select: { name: true } } } },
        assignee: { select: { id: true, fullName: true, avatarUrl: true } },
        responses: { orderBy: { createdAt: "desc" }, take: 3, include: { author: { select: { fullName: true } }, approver: { select: { fullName: true } } } },
      },
    }),
    db.review.count({ where }),
  ]);
  return { items, total };
}

async function loadReview(user: SessionUser, id: string) {
  const r = await db.review.findUnique({ where: { id }, include: { profile: true } });
  if (!r) throw notFound("Review");
  const scope = await getScope(user);
  assertCompany(scope, r.profile.companyId);
  return { r, scope };
}

export async function assignReview(user: SessionUser, id: string, assigneeId: string | null) {
  const { r, scope } = await loadReview(user, id);
  if (scope.role === "MEMBER") {
    // Members may pick up unassigned reviews or release their own — never take a colleague's.
    const claim = assigneeId === user.id && (!r.assigneeId || r.assigneeId === user.id);
    const release = assigneeId === null && r.assigneeId === user.id;
    if (!claim && !release) throw forbidden(r.assigneeId && r.assigneeId !== user.id ? "This review is assigned to someone else" : "Team members can only assign reviews to themselves");
  }
  if (assigneeId) {
    const ok = await db.user.findFirst({ where: { id: assigneeId, isActive: true, OR: [{ role: "SUPER_ADMIN" }, { companyMemberships: { some: { companyId: r.profile.companyId } } }] } });
    if (!ok) throw badRequest("Assignee must be an active member of the company");
  }
  await db.review.update({ where: { id }, data: { assigneeId } });
  if (assigneeId && assigneeId !== user.id) await notify([assigneeId], { type: "REVIEW_NEW", title: `Review assigned to you: ${"★".repeat(r.rating)} ${r.reviewerName ?? ""}`, link: `/google/business?tab=reviews&profileId=${r.profileId}`, companyId: r.profile.companyId });
  await audit({ userId: user.id, action: "review.assign", entityType: "Review", entityId: id, companyId: r.profile.companyId, summary: `Assigned review to ${assigneeId ?? "nobody"}` });
}

/** Create/update the working draft for a review; `submit` sends it to a manager for approval. */
export async function saveDraft(user: SessionUser, id: string, body: string, submit: boolean, aiGenerated = false) {
  const { r, scope } = await loadReview(user, id);
  if (scope.role === "MEMBER" && r.assigneeId && r.assigneeId !== user.id) throw forbidden("This review is assigned to someone else");
  const text = body.trim();
  if (text.length < 2) throw badRequest("Write a response first");
  if (text.length > 4000) throw badRequest("Google limits replies to 4,096 characters");
  const open = await db.reviewResponse.findFirst({ where: { reviewId: id, status: { in: ["DRAFT", "PENDING_APPROVAL", "REJECTED", "APPROVED"] } }, orderBy: { createdAt: "desc" } });
  // A reply under review is frozen, so the approver always approves exactly the text they read.
  if (open?.status === "PENDING_APPROVAL") throw badRequest("This reply is waiting for approval and can't be changed. A manager can approve it or request changes.");
  if (open?.status === "APPROVED") throw badRequest("An approved reply is waiting to be published — publish it (or record it as posted) first.");
  if (open && scope.role === "MEMBER" && open.authorId !== user.id) throw forbidden("This draft belongs to a colleague");
  const status = submit ? "PENDING_APPROVAL" : "DRAFT";
  const resp = open
    ? await db.reviewResponse.update({ where: { id: open.id }, data: { body: text, status, authorId: user.id, aiGenerated, reviewNote: null } })
    : await db.reviewResponse.create({ data: { reviewId: id, body: text, status, authorId: user.id, aiGenerated } });
  if (!r.assigneeId) await db.review.update({ where: { id }, data: { assigneeId: user.id } });
  if (submit) {
    await notify(await companyReviewers(r.profile.companyId), { type: "TASK_SUBMITTED", title: `Review reply needs approval — ${r.profile.name}`, body: text.slice(0, 140), link: `/google/business?tab=reviews&pending=1`, companyId: r.profile.companyId }, user.id);
  }
  await audit({ userId: user.id, action: submit ? "review.reply_submit" : "review.reply_draft", entityType: "Review", entityId: id, companyId: r.profile.companyId, summary: `${submit ? "Submitted" : "Saved"} reply draft (${r.rating}★ review)` });
  return resp;
}

/** Manager approves → publish to Google (API profiles). Manual profiles stay APPROVED until someone records it as posted. */
export async function decide(user: SessionUser, responseId: string, decision: "APPROVE" | "REJECT", note?: string | null) {
  if (!can(user.role, "task.approve")) throw forbidden();
  const resp = await db.reviewResponse.findUnique({ where: { id: responseId }, include: { review: { include: { profile: true } } } });
  if (!resp) throw notFound("Reply");
  assertManages(await getScope(user), resp.review.profile.companyId);
  if (resp.status !== "PENDING_APPROVAL" && !(decision === "APPROVE" && resp.status === "APPROVED")) throw badRequest("Only replies awaiting approval can be decided");
  if (decision === "REJECT") {
    await db.reviewResponse.update({ where: { id: responseId }, data: { status: "REJECTED", approverId: user.id, reviewNote: note ?? null } });
    await notify([resp.authorId], { type: "TASK_REJECTED", title: "Review reply needs changes", body: note ?? undefined, link: `/google/business?tab=reviews&profileId=${resp.review.profileId}`, companyId: resp.review.profile.companyId }, user.id);
    await audit({ userId: user.id, action: "review.reply_reject", entityType: "Review", entityId: resp.reviewId, companyId: resp.review.profile.companyId, summary: "Rejected review reply", after: { note } });
    return { status: "REJECTED" };
  }
  await db.reviewResponse.update({ where: { id: responseId }, data: { status: "APPROVED", approverId: user.id, reviewNote: note ?? null } });
  await audit({ userId: user.id, action: "review.reply_approve", entityType: "Review", entityId: resp.reviewId, companyId: resp.review.profile.companyId, summary: "Approved review reply" });
  const p = resp.review.profile;
  if (p.integrationId && p.externalId && resp.review.externalId && resp.review.source === "API") return publish(user, responseId);
  await notify([resp.authorId], { type: "TASK_APPROVED", title: "Review reply approved — post it on Google and mark it as posted", link: `/google/business?tab=reviews&profileId=${p.id}`, companyId: p.companyId }, user.id);
  return { status: "APPROVED" };
}

export async function publish(user: SessionUser, responseId: string) {
  const resp = await db.reviewResponse.findUnique({ where: { id: responseId }, include: { review: { include: { profile: true } } } });
  if (!resp) throw notFound("Reply");
  assertManages(await getScope(user), resp.review.profile.companyId);
  if (resp.status !== "APPROVED") throw badRequest("Only approved replies can be published");
  const p = resp.review.profile;
  if (!p.integrationId || !p.externalId || !resp.review.externalId) throw badRequest("This profile isn't connected to Google — post the reply manually, then mark it as posted");
  try {
    const out = await gbpReply(p.integrationId, p.externalId, resp.review.externalId, resp.body);
    const at = out.updateTime ? new Date(out.updateTime) : new Date();
    await db.$transaction([
      db.reviewResponse.update({ where: { id: responseId }, data: { status: "PUBLISHED", publishedAt: at, publishError: null } }),
      db.review.update({ where: { id: resp.reviewId }, data: { replyText: out.comment ?? resp.body, repliedAt: at } }),
    ]);
    await notify([resp.authorId], { type: "TASK_APPROVED", title: "Your review reply is live on Google", link: `/google/business?tab=reviews&profileId=${p.id}`, companyId: p.companyId }, user.id);
    await audit({ userId: user.id, action: "review.reply_publish", entityType: "Review", entityId: resp.reviewId, companyId: p.companyId, summary: "Published review reply to Google" });
    return { status: "PUBLISHED" };
  } catch (e) {
    await db.reviewResponse.update({ where: { id: responseId }, data: { publishError: (e as Error).message.slice(0, 500) } });
    throw e;
  }
}

/** Manual profiles (or replies posted by hand): record that the approved reply is live. */
export async function markPosted(user: SessionUser, responseId: string) {
  const resp = await db.reviewResponse.findUnique({ where: { id: responseId }, include: { review: { include: { profile: true } } } });
  if (!resp) throw notFound("Reply");
  const scope = await getScope(user);
  assertCompany(scope, resp.review.profile.companyId);
  if (resp.status !== "APPROVED") throw badRequest("Only approved replies can be marked as posted");
  if (scope.role === "MEMBER" && resp.authorId !== user.id) throw forbidden();
  // Connected profiles publish through the API; Google is the source of truth for what's live there.
  if (resp.review.profile.integrationId && resp.review.source === "API") throw badRequest("This profile is connected to Google — use Publish; a manual 'posted' mark would be overwritten by the next sync");
  await db.$transaction([
    db.reviewResponse.update({ where: { id: responseId }, data: { status: "PUBLISHED", publishedAt: new Date() } }),
    db.review.update({ where: { id: resp.reviewId }, data: { replyText: resp.body, repliedAt: new Date() } }),
  ]);
  await audit({ userId: user.id, action: "review.reply_manual", entityType: "Review", entityId: resp.reviewId, companyId: resp.review.profile.companyId, summary: "Recorded review reply as posted manually" });
}

// ───────────── Manual profiles & reviews (fallback when the API isn't available) ─────────────

export async function createManualProfile(user: SessionUser, input: { companyId: string; name: string; address?: string | null; phone?: string | null; website?: string | null; category?: string | null; description?: string | null; mapsUrl?: string | null }) {
  assertManages(await getScope(user), input.companyId);
  const p = await db.businessProfile.create({ data: { ...input, source: "MANUAL" } });
  await audit({ userId: user.id, action: "gbp.manual_create", entityType: "BusinessProfile", entityId: p.id, companyId: input.companyId, summary: `Added manual Business Profile ${p.name}` });
  return p;
}

export async function updateProfile(user: SessionUser, id: string, input: { name?: string; address?: string | null; phone?: string | null; website?: string | null; category?: string | null; description?: string | null; mapsUrl?: string | null }) {
  const p = await db.businessProfile.findUnique({ where: { id } });
  if (!p) throw notFound("Business Profile");
  assertManages(await getScope(user), p.companyId);
  if (p.integrationId && p.externalId) {
    // Connected profiles: Google is the source of truth. Only the description is pushed back through the API.
    const keys = Object.keys(input).filter((k) => input[k as keyof typeof input] !== undefined);
    if (keys.some((k) => k !== "description")) throw badRequest("Connected profiles are edited on Google; only the business description can be updated from here");
    if (input.description == null) throw badRequest("Enter a description");
    if (input.description.length > 750) throw badRequest("Google limits descriptions to 750 characters");
    const loc = mapGbpLocation(await gbpUpdateDescription(p.integrationId, p.externalId, input.description));
    await db.businessProfile.update({ where: { id }, data: { description: loc.description ?? input.description } });
  } else {
    await db.businessProfile.update({ where: { id }, data: input });
  }
  await audit({ userId: user.id, action: "gbp.update", entityType: "BusinessProfile", entityId: id, companyId: p.companyId, summary: `Updated Business Profile ${p.name}${p.integrationId ? " (pushed to Google)" : ""}`, before: { description: p.description }, after: input });
}

export async function addManualReview(user: SessionUser, profileId: string, input: { reviewerName?: string | null; rating: number; content?: string | null; reviewedAt: Date; replyText?: string | null }) {
  const p = await db.businessProfile.findUnique({ where: { id: profileId } });
  if (!p) throw notFound("Business Profile");
  const scope = await getScope(user);
  assertCompany(scope, p.companyId);
  if (p.integrationId || p.source !== "MANUAL") throw badRequest("Reviews for Google-connected profiles come from Google automatically");
  if (input.reviewedAt > new Date()) throw badRequest("Review date can't be in the future");
  // An existing reply recorded with the review bypasses the approval flow, so only managers may record one.
  if (input.replyText && scope.role === "MEMBER") throw forbidden("Team members record the review only; write the reply through the approval workflow");
  const r = await db.review.create({ data: { profileId, reviewerName: input.reviewerName ?? null, rating: input.rating, content: input.content ?? null, reviewedAt: input.reviewedAt, replyText: input.replyText ?? null, repliedAt: input.replyText ? new Date() : null, source: "MANUAL" } });
  const agg = await db.review.aggregate({ where: { profileId }, _avg: { rating: true }, _count: true });
  await db.businessProfile.update({ where: { id: profileId }, data: { averageRating: agg._avg.rating, totalReviews: agg._count } });
  await audit({ userId: user.id, action: "gbp.manual_review", entityType: "Review", entityId: r.id, companyId: p.companyId, summary: `Recorded ${input.rating}★ review manually` });
  return r;
}
