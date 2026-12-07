// Scheduled jobs. No "server-only" import so the CLI runner (scripts/run-jobs.ts) can use it.
// Trigger: POST /api/cron/run with header "Authorization: Bearer $CRON_SECRET" (e.g. hourly),
// or `npm run jobs:run`. In production, schedule via BullMQ/Redis, Vercel Cron or system cron.
import { addHours } from "date-fns";
import { db } from "../db";
import { log } from "../log";
import { addDaysKey, todayKey } from "../utils";
import { backlinkMonitor, rankTracking, scheduledAudits } from "./seo";
import { googleSync } from "./google";
import { budgetAlerts, metaTokenExpiry, socialAdsSync, socialPublish } from "./social-ads";
import { aeoTracking, competitorSync, reportSchedules } from "./competitors";
import { slackAlertsJob } from "../integrations/slack";

const slackAlerts = () => slackAlertsJob();

const OPEN = ["NOT_STARTED", "IN_PROGRESS", "REVISION_REQUIRED"] as const;

/** "Due today/tomorrow" and overdue reminders (deadlines are calendar days), at most once per 20h per task. */
export async function deadlineReminders(now = new Date()) {
  const remindBefore = addHours(now, -20);
  const today = todayKey(now);
  const tasks = await db.task.findMany({
    where: {
      status: { in: [...OPEN] },
      assigneeId: { not: null },
      dueDate: { not: null, lte: addDaysKey(today, 1) },
      OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: remindBefore } }],
    },
    select: { id: true, title: true, dueDate: true, assigneeId: true, companyId: true, company: { select: { managerId: true } } },
    take: 5000,
  });
  let dueSoon = 0;
  let overdue = 0;
  for (const t of tasks) {
    const isOverdue = t.dueDate! < today; // the whole deadline day has passed
    const recipients = isOverdue ? [t.assigneeId!, t.company.managerId].filter((x): x is string => !!x) : [t.assigneeId!];
    await db.notification.createMany({
      data: [...new Set(recipients)].map((userId) => ({
        userId,
        companyId: t.companyId,
        type: isOverdue ? ("TASK_OVERDUE" as const) : ("TASK_DEADLINE" as const),
        title: isOverdue ? `Overdue: ${t.title}` : `${t.dueDate!.getTime() === today.getTime() ? "Due today" : "Due tomorrow"}: ${t.title}`,
        link: `/tasks/${t.id}`,
      })),
    });
    await db.task.update({ where: { id: t.id }, data: { lastReminderAt: now } });
    isOverdue ? overdue++ : dueSoon++;
  }
  return { dueSoon, overdue };
}

/** Housekeeping: expired sessions, tokens and rate-limit windows; job history older than 30 days. */
export async function cleanup(now = new Date()) {
  const [s, t, r, j] = await Promise.all([
    db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.verificationToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }),
    db.jobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 30 * 864e5) } } }),
  ]);
  return { sessions: s.count, tokens: t.count, rateLimits: r.count, jobRuns: j.count };
}

export const JOBS = { socialPublish, deadlineReminders, cleanup, scheduledAudits, backlinkMonitor, rankTracking, googleSync, socialAdsSync, budgetAlerts, metaTokenExpiry, competitorSync, aeoTracking, reportSchedules, slackAlerts } as const;
export type JobName = keyof typeof JOBS;

/**
 * A run that hasn't finished after this long is treated as interrupted (process restarted, deploy, crash) and the
 * next run may start. Short for the 5-minute publisher so scheduled posts are never held up for long.
 */
const STALE_MS: Partial<Record<JobName, number>> = { socialPublish: 15 * 60_000, slackAlerts: 15 * 60_000, cleanup: 30 * 60_000 };
const staleAfter = (name: JobName) => STALE_MS[name] ?? 2 * 3600e3;

/**
 * Run one job with history and overlap protection: if the same job is still running (another cron tick, another
 * instance) this call is skipped. Every run is recorded in JobRun (status page, monitoring).
 */
export async function runJob(name: JobName): Promise<unknown> {
  const started = Date.now();
  // Claim under a transaction-scoped advisory lock so two instances can't both start the same job.
  const run = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"job:" + name}))`;
    const running = await tx.jobRun.findFirst({ where: { job: name, finishedAt: null, startedAt: { gt: new Date(started - staleAfter(name)) } } });
    if (running) return null;
    // Older unfinished runs never completed — close them so status pages don't show them as running forever.
    await tx.jobRun.updateMany({ where: { job: name, finishedAt: null }, data: { finishedAt: new Date(started), ok: false, error: "Interrupted (the process stopped before the job finished)" } });
    return tx.jobRun.create({ data: { job: name } });
  });
  if (!run) {
    log("warn", "Job skipped: previous run still in progress", { job: name });
    return { skipped: "previous run still in progress" };
  }
  try {
    const result = await JOBS[name]();
    const json = JSON.stringify(result ?? null);
    await db.jobRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), durationMs: Date.now() - started, ok: true, result: json.length < 4000 ? JSON.parse(json) : { truncated: true } } });
    log("info", "Job finished", { job: name, ms: Date.now() - started });
    return result;
  } catch (e) {
    const message = (e as Error).message ?? String(e);
    await db.jobRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), durationMs: Date.now() - started, ok: false, error: message.slice(0, 2000) } }).catch(() => {});
    log("error", "Job failed", { job: name, ms: Date.now() - started, err: e });
    return { error: message };
  }
}

export async function runAll() {
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(JOBS) as JobName[]) out[name] = await runJob(name);
  return out;
}
