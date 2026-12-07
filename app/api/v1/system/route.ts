import { withApi, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { forbidden, notFound } from "@/lib/errors";
import { JOBS, runJob, type JobName } from "@/lib/jobs";
import { systemStatus } from "@/lib/system";
import { audit } from "@/lib/services/audit";

async function superAdmin() {
  const u = await requireUser();
  if (u.role !== "SUPER_ADMIN") throw forbidden("Only Super Admins can see system status");
  return u;
}

/** GET /system — version, database, scheduled jobs, production-readiness checks (Super Admin). */
export const GET = withApi(async () => {
  await superAdmin();
  return systemStatus();
});

/** POST /system?job=<name> — run one scheduled job now (Super Admin). */
export const POST = withApi(async (req) => {
  const u = await superAdmin();
  const job = req.nextUrl.searchParams.get("job") ?? "";
  if (!Object.hasOwn(JOBS, job)) throw notFound("Job");
  await rateLimit(`sysjob:${u.id}`, 30, 60 * 60_000);
  await audit({ userId: u.id, action: "system.job_run", entityType: "Job", entityId: job, summary: `Ran job "${job}" manually` });
  return { job, result: await runJob(job as JobName) };
});
