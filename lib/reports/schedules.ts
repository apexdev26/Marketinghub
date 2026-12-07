import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertManages, getScope } from "@/lib/auth/scope";
import { ApiError, badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { notify } from "@/lib/services/notifications";
import { readyProviders, WRITERS } from "@/lib/ai/config";
import { categoryByKey, SECTION_KEYS, type ScopeType, type SectionKey } from "./catalogue";
import { cleanFormats, cleanRecipients, deliverReport } from "./deliver";
import { createReport, draftSummary, resolveScope } from "./generate";
import { nextRun, schedulePeriod } from "./period";

export const FREQUENCIES = ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "CUSTOM"] as const;
export type ScheduleInput = { name: string; scopeType: ScopeType; companyId?: string | null; scopeId?: string | null; type: string; frequency: (typeof FREQUENCIES)[number]; intervalDays?: number | null; sections?: SectionKey[]; recipients: string[]; formats: string[]; aiSummary?: boolean; isActive?: boolean };

/** Managers configure schedules for companies they manage; all-company schedules are Super Admin only. */
async function authorise(user: SessionUser, input: Pick<ScheduleInput, "scopeType" | "companyId" | "scopeId">) {
  const scope = await getScope(user);
  if (scope.role === "MEMBER") throw forbidden("Report schedules are managed by managers");
  if (input.scopeType === "all" && user.role !== "SUPER_ADMIN") throw forbidden("All-company schedules are for Super Admins");
  if (input.companyId) assertManages(scope, input.companyId);
  await resolveScope(user, input); // validates the target (website/project/employee belongs to the company…)
}

function validate(input: Partial<ScheduleInput>) {
  if (input.type !== undefined && !categoryByKey(input.type)) throw badRequest("Unknown report type");
  if (input.frequency === "CUSTOM" && !(input.intervalDays && input.intervalDays >= 1 && input.intervalDays <= 366)) throw badRequest("Custom schedules need an interval of 1–366 days");
  if (input.sections) input.sections = input.sections.filter((s) => SECTION_KEYS.includes(s));
}

export async function listSchedules(user: SessionUser) {
  const scope = await getScope(user);
  if (scope.role === "MEMBER") return [];
  return db.reportSchedule.findMany({
    where: scope.all ? {} : { OR: [{ companyId: { in: scope.companyIds } }, { companyId: null, createdById: user.id }] },
    include: { company: { select: { name: true } }, createdBy: { select: { fullName: true } }, reports: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, createdAt: true, delivery: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function createSchedule(user: SessionUser, input: ScheduleInput) {
  validate(input);
  await authorise(user, input);
  const s = await db.reportSchedule.create({
    data: { name: input.name.trim().slice(0, 150), companyId: input.scopeType === "all" ? null : (input.companyId ?? null), scopeType: input.scopeType, scopeId: input.scopeId ?? null, type: input.type, frequency: input.frequency, intervalDays: input.frequency === "CUSTOM" ? input.intervalDays : null, sections: input.sections ?? [], recipients: cleanRecipients(input.recipients), formats: cleanFormats(input.formats), aiSummary: !!input.aiSummary, isActive: input.isActive ?? true, nextRunAt: nextRun(input.frequency, new Date(), input.intervalDays), createdById: user.id },
  });
  await audit({ userId: user.id, action: "report.schedule_create", entityType: "ReportSchedule", entityId: s.id, companyId: s.companyId, summary: `Scheduled "${s.name}" (${s.frequency.toLowerCase()}) to ${s.recipients.length} recipient(s)` });
  return s;
}

async function load(user: SessionUser, id: string) {
  const s = await db.reportSchedule.findUnique({ where: { id } });
  if (!s) throw notFound("Schedule");
  const scope = await getScope(user);
  if (scope.role === "MEMBER") throw notFound("Schedule");
  if (s.companyId) assertManages(scope, s.companyId);
  else if (user.role !== "SUPER_ADMIN" && s.createdById !== user.id) throw notFound("Schedule");
  return s;
}

export async function updateSchedule(user: SessionUser, id: string, input: Partial<ScheduleInput>) {
  const s = await load(user, id);
  // A custom schedule keeps its existing interval unless a new one is given.
  validate({ ...input, intervalDays: input.intervalDays ?? (input.frequency === "CUSTOM" ? s.intervalDays : input.intervalDays) });
  const data: Prisma.ReportScheduleUpdateInput = {};
  if (input.name !== undefined) data.name = input.name.trim().slice(0, 150);
  if (input.type !== undefined) data.type = input.type;
  if (input.sections !== undefined) data.sections = input.sections;
  if (input.recipients !== undefined) data.recipients = cleanRecipients(input.recipients);
  if (input.formats !== undefined) data.formats = cleanFormats(input.formats);
  if (input.aiSummary !== undefined) data.aiSummary = input.aiSummary;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.frequency !== undefined || input.intervalDays !== undefined) {
    const f = input.frequency ?? s.frequency;
    const iv = input.intervalDays ?? s.intervalDays;
    if (f === "CUSTOM" && !iv) throw badRequest("Custom schedules need an interval");
    data.frequency = f;
    data.intervalDays = f === "CUSTOM" ? iv : null;
    data.nextRunAt = nextRun(f, new Date(), iv);
  }
  await db.reportSchedule.update({ where: { id }, data });
  await audit({ userId: user.id, action: "report.schedule_update", entityType: "ReportSchedule", entityId: id, companyId: s.companyId, summary: `Updated schedule "${s.name}"` });
  return { ok: true };
}

export async function deleteSchedule(user: SessionUser, id: string) {
  const s = await load(user, id);
  await db.reportSchedule.delete({ where: { id } });
  await audit({ userId: user.id, action: "report.schedule_delete", entityType: "ReportSchedule", entityId: id, companyId: s.companyId, summary: `Deleted schedule "${s.name}"` });
  return { ok: true };
}

/**
 * Run one schedule: generate the report for its last complete period (as its creator), then either email it, or —
 * with an AI summary — draft the summary, submit it for approval and send once a manager approves it.
 */
export async function runSchedule(id: string, now = new Date(), opts: { manual?: boolean } = {}) {
  const s = await db.reportSchedule.findUniqueOrThrow({ where: { id }, include: { createdBy: { select: { id: true, role: true, fullName: true, isActive: true } } } });
  // The schedule runs with its creator's rights — re-check them every time (people get deactivated or change role).
  if (!s.createdBy.isActive) throw new Error("The schedule's creator is deactivated — another manager needs to recreate it");
  if (s.createdBy.role === "MEMBER") throw new Error("The schedule's creator is no longer a manager — another manager needs to recreate it");
  if (s.scopeType === "all" && s.createdBy.role !== "SUPER_ADMIN") throw new Error("All-company schedules need a Super Admin as creator — a Super Admin needs to recreate it");
  // Claim this run so the hourly job and "Run now" (or two clicks) can't both send it.
  const claimed = opts.manual
    ? await db.reportSchedule.updateMany({ where: { id, OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(now.getTime() - 60_000) } }] }, data: { lastRunAt: now } })
    : await db.reportSchedule.updateMany({ where: { id, isActive: true, nextRunAt: { lte: now } }, data: { lastRunAt: now, nextRunAt: nextRun(s.frequency, now, s.intervalDays) } });
  if (!claimed.count) {
    if (opts.manual) throw badRequest("This schedule ran less than a minute ago");
    return { reportId: null, result: "skipped (already run)" };
  }
  const p = schedulePeriod(s.frequency, now, s.intervalDays);
  const r = await createReport(s.createdBy, { scopeType: s.scopeType as ScopeType, companyId: s.companyId, scopeId: s.scopeId, type: s.type, periodKind: p.kind, from: p.start, to: p.end, sections: s.sections as SectionKey[] }, { scheduleId: s.id, now });
  await db.report.update({ where: { id: r.id }, data: { recipients: s.recipients, formats: s.formats } });
  let result: string;
  const canAi = s.aiSummary && (await readyProviders()).some((x) => WRITERS.includes(x.key));
  if (canAi) {
    await draftSummary(s.createdBy, r.id, null, { submit: true });
    await db.report.update({ where: { id: r.id }, data: { delivery: "AWAITING_APPROVAL" } });
    result = "awaiting summary approval";
  } else {
    await deliverReport(r.id);
    result = s.aiSummary ? "sent without AI summary (no AI provider configured)" : "sent";
  }
  await db.reportSchedule.update({ where: { id: s.id }, data: { lastError: null } }); // run time / next run were set when the run was claimed
  // "Report generated" notification for the schedule's owner (also forwarded to Slack when configured).
  await notify([s.createdById], { type: "REPORT_READY", title: `Scheduled report ready: ${r.title.slice(0, 120)}`, body: canAi ? "Waiting for a manager to approve the AI summary before it is emailed." : `Emailed to ${s.recipients.length} recipient(s).`, link: `/reports/${r.id}`, companyId: r.companyId ?? undefined });
  return { reportId: r.id, result };
}

export async function runScheduleNow(user: SessionUser, id: string) {
  await load(user, id);
  try {
    return await runSchedule(id, new Date(), { manual: true });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const message = (e as Error).message.slice(0, 500);
    await db.reportSchedule.update({ where: { id }, data: { lastError: message } });
    throw badRequest(message);
  }
}

/** Hourly job: every active schedule whose next run time has passed. */
export async function reportSchedulesJob(now = new Date()) {
  const due = await db.reportSchedule.findMany({ where: { isActive: true, nextRunAt: { lte: now }, OR: [{ companyId: null }, { company: { archivedAt: null } }] }, take: 50, orderBy: { nextRunAt: "asc" } });
  let sent = 0;
  let failed = 0;
  for (const s of due) {
    try {
      await runSchedule(s.id, now);
      sent++;
    } catch (e) {
      failed++;
      // Don't retry every hour forever: move on to the next period and keep the error visible.
      await db.reportSchedule.update({ where: { id: s.id }, data: { lastError: (e as Error).message.slice(0, 500), lastRunAt: now, nextRunAt: nextRun(s.frequency, now, s.intervalDays) } });
      await notify([s.createdById], { type: "REPORT_READY", title: `Scheduled report failed: ${s.name}`, body: (e as Error).message.slice(0, 200), link: "/reports/schedules", companyId: s.companyId ?? undefined }).catch(() => {});
    }
  }
  return { due: due.length, sent, failed };
}
