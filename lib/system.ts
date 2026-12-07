import "server-only";
import { db } from "@/lib/db";
import { JOBS, type JobName } from "@/lib/jobs";
import { readyProviders } from "@/lib/ai/config";

const startedAt = Date.now();
export const APP_VERSION = process.env.APP_VERSION ?? process.env.npm_package_version ?? "dev";

/** How often each job is expected to succeed (hourly cron) — used to flag stale jobs. */
const EXPECTED_HOURS: Partial<Record<JobName, number>> = { socialPublish: 2, slackAlerts: 2, cleanup: 26 };

export async function dbCheck() {
  const t = Date.now();
  try {
    await db.$queryRaw`SELECT 1`;
    return { ok: true, latencyMs: Date.now() - t };
  } catch {
    return { ok: false, latencyMs: Date.now() - t };
  }
}

export async function jobStatus() {
  const since = new Date(Date.now() - 864e5);
  const names = Object.keys(JOBS) as JobName[];
  const [lastRuns, lastOk, failures] = await Promise.all([
    db.jobRun.findMany({ where: { job: { in: names } }, orderBy: { startedAt: "desc" }, distinct: ["job"], select: { job: true, startedAt: true, finishedAt: true, ok: true, durationMs: true, error: true } }),
    db.jobRun.findMany({ where: { job: { in: names }, ok: true }, orderBy: { startedAt: "desc" }, distinct: ["job"], select: { job: true, startedAt: true } }),
    db.jobRun.groupBy({ by: ["job"], where: { ok: false, startedAt: { gte: since } }, _count: true }),
  ]);
  return names.map((job) => {
    const last = lastRuns.find((r) => r.job === job) ?? null;
    const success = lastOk.find((r) => r.job === job)?.startedAt ?? null;
    const expected = EXPECTED_HOURS[job] ?? 3;
    return {
      job,
      lastRunAt: last?.startedAt ?? null,
      running: !!last && !last.finishedAt,
      lastOk: last?.ok ?? null,
      lastDurationMs: last?.durationMs ?? null,
      lastError: last?.ok === false ? last.error : null,
      lastSuccessAt: success,
      failures24h: failures.find((f) => f.job === job)?._count ?? 0,
      stale: !success || Date.now() - success.getTime() > expected * 3600e3,
    };
  });
}

/** Production readiness checks — values are never returned, only whether they look right. */
export async function configChecks() {
  const env = process.env;
  const https = (env.APP_URL ?? "").startsWith("https://");
  const ai = await readyProviders().catch(() => []);
  const keyLen = env.ENCRYPTION_KEY ? Buffer.from(env.ENCRYPTION_KEY, "base64").length : 0;
  return [
    { key: "encryption", label: "ENCRYPTION_KEY is 32 bytes", ok: keyLen === 32, critical: true },
    { key: "cron", label: "CRON_SECRET is set (16+ characters)", ok: (env.CRON_SECRET ?? "").length >= 16, critical: true },
    { key: "https", label: "APP_URL uses https (secure cookies, HSTS)", ok: https, critical: true },
    { key: "verify", label: "Email verification required (REQUIRE_EMAIL_VERIFICATION=true)", ok: env.REQUIRE_EMAIL_VERIFICATION === "true", critical: false },
    { key: "smtp", label: "SMTP configured (password resets, invites, reports)", ok: !!env.SMTP_HOST, critical: true },
    { key: "storage", label: `File storage: ${env.STORAGE_DRIVER ?? "local"}${env.STORAGE_DRIVER === "s3" ? "" : " (use s3 with more than one app instance)"}`, ok: env.STORAGE_DRIVER === "s3" || !!env.STORAGE_LOCAL_DIR, critical: false },
    { key: "proxy", label: "TRUST_PROXY set when behind a load balancer (per-IP login limits)", ok: env.TRUST_PROXY === "true", critical: false },
    { key: "private", label: "ALLOW_PRIVATE_FETCH is off (SSRF protection)", ok: env.ALLOW_PRIVATE_FETCH !== "true", critical: true },
    { key: "ai", label: `AI providers configured: ${ai.length}`, ok: ai.length > 0, critical: false },
  ];
}

export async function systemStatus() {
  const [database, jobs, config, size, counts, twoFa] = await Promise.all([
    dbCheck(),
    jobStatus(),
    configChecks(),
    db.$queryRaw<{ size: bigint }[]>`SELECT pg_database_size(current_database()) AS size`.then((r) => Number(r[0].size)).catch(() => null),
    Promise.all([db.company.count({ where: { archivedAt: null } }), db.user.count({ where: { isActive: true } }), db.task.count(), db.session.count({ where: { expiresAt: { gt: new Date() } } })]),
    db.user.groupBy({ by: ["role"], where: { isActive: true }, _count: true }).then(async (roles) => ({ roles, enabled: await db.user.groupBy({ by: ["role"], where: { isActive: true, twoFactorEnabled: true }, _count: true }) })),
  ]);
  return {
    version: APP_VERSION,
    node: process.version,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    database: { ...database, sizeBytes: size },
    counts: { companies: counts[0], users: counts[1], tasks: counts[2], sessions: counts[3] },
    twoFactor: twoFa.roles.map((r) => ({ role: r.role, users: r._count, enabled: twoFa.enabled.find((e) => e.role === r.role)?._count ?? 0 })),
    jobs,
    config,
  };
}
