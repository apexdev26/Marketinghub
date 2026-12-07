import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { JOBS, runAll, runJob, type JobName } from "@/lib/jobs";

/** POST /api/cron/run[?job=socialPublish,…] — all jobs (hourly) or selected ones (e.g. the publisher every 5 minutes). */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  const ok = b.length >= 16 && a.length === b.length && timingSafeEqual(a, b); // byte lengths, so multi-byte input can't throw
  if (!ok) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const only = req.nextUrl.searchParams.get("job")?.split(",").filter(Boolean);
  if (!only?.length) return NextResponse.json(await runAll());
  const unknown = only.filter((j) => !Object.hasOwn(JOBS, j));
  if (unknown.length) return NextResponse.json({ error: `Unknown job(s): ${unknown.join(", ")}` }, { status: 400 });
  const out: Record<string, unknown> = {};
  for (const name of only) out[name] = await runJob(name as JobName);
  return NextResponse.json(out);
}

/** Vercel Cron calls with GET and sends `Authorization: Bearer $CRON_SECRET`, so GET runs the same checks. */
export const GET = POST;

// Jobs (site audits, syncs) can run for minutes.
export const maxDuration = 300;
