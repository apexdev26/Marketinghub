import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { APP_VERSION, dbCheck } from "@/lib/system";

/**
 * GET /api/health — public liveness/readiness probe for load balancers and uptime monitors.
 * 200 when the database answers, 503 otherwise. `jobs` is "stale" when the scheduler hasn't completed a run for
 * 3 hours (cron not configured or failing) — alert on it, but the app itself is still serving.
 * Nothing sensitive is returned.
 */
export async function GET() {
  const database = await dbCheck();
  if (!database.ok) return NextResponse.json({ status: "degraded", db: "unreachable", version: APP_VERSION }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const lastRun = await db.jobRun.findFirst({ where: { ok: true }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }).catch(() => null);
  const jobs = lastRun && Date.now() - lastRun.startedAt.getTime() < 3 * 3600e3 ? "ok" : "stale";
  return NextResponse.json({ status: "ok", db: "ok", dbLatencyMs: database.latencyMs, jobs, version: APP_VERSION, time: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
}
