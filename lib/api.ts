import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { ApiError, badRequest } from "./errors";
import { ProviderError } from "./integrations/http";
import { db } from "./db";
import { errorId, log } from "./log";

type Ctx<P> = { params: Promise<P> };

/** Wraps a route handler with uniform JSON error handling. */
export function withApi<P = Record<string, string>>(
  handler: (req: NextRequest, ctx: { params: P }) => Promise<unknown>,
) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      const params = (await ctx?.params) ?? ({} as P);
      const result = await handler(req, { params });
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      return toErrorResponse(err, req);
    }
  };
}

export function toErrorResponse(err: unknown, req?: Request) {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message, details: err.details }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      { error: "Validation failed", details: err.flatten().fieldErrors },
      { status: 422 },
    );
  }
  // A third-party API failed (its message names the provider and never contains credentials or tokenised URLs).
  if (err instanceof ProviderError) {
    return NextResponse.json({ error: err.message.slice(0, 500) }, { status: err.status === 429 ? 429 : 502 });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") return NextResponse.json({ error: "A record with these values already exists" }, { status: 409 });
    if (err.code === "P2025") return NextResponse.json({ error: "Record not found" }, { status: 404 });
  }
  const ref = errorId();
  log("error", "Unhandled API error", { ref, path: req ? new URL(req.url).pathname : undefined, method: req?.method, err });
  return NextResponse.json({ error: `Something went wrong. Please try again (reference ${ref}).`, ref }, { status: 500 });
}

export async function parseBody<S extends ZodTypeAny>(req: NextRequest, schema: S): Promise<z.output<S>> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw badRequest("Invalid JSON body");
  }
  return schema.parse(json);
}

/** multipart/form-data body, or 400 (not 500) when the request isn't a valid multipart upload. */
export async function parseForm(req: Request): Promise<FormData> {
  try {
    return await req.formData();
  } catch {
    throw badRequest("Send the file as multipart/form-data");
  }
}

/** A paging number from a query string: a non-negative integer (capped), or undefined when missing/invalid. */
export function pageNum(v: string | null | undefined, max = 100_000) {
  const n = Number(v);
  return v != null && v !== "" && Number.isInteger(n) && n >= 0 ? Math.min(n, max) : undefined;
}

export function pageParams(sp: URLSearchParams | Record<string, string | string[] | undefined>, defaultSize = 20) {
  const get = (k: string) => (sp instanceof URLSearchParams ? sp.get(k) : (sp[k] as string | undefined)) ?? undefined;
  const page = Math.max(1, Number(get("page")) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(get("pageSize")) || defaultSize));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

/**
 * Client IP, or null when it can't be known reliably. X-Forwarded-For is client-controlled, so it is only trusted
 * when TRUST_PROXY=true (app behind a proxy that sets it). Callers skip per-IP limits on null — one shared bucket for
 * every visitor would let anyone lock everybody out.
 */
export function clientIp(req: { headers: Headers }) {
  if (process.env.TRUST_PROXY !== "true") return null;
  const xff = req.headers.get("x-forwarded-for")?.split(",") ?? [];
  return xff[xff.length - 1]?.trim() || null; // last hop = the address our proxy saw
}

// Fixed-window rate limiting stored in PostgreSQL (RateLimitBucket), so limits hold across app instances and
// restarts without needing Redis. One atomic upsert per check; expired rows are removed by the `cleanup` job.

/** Add `cost` to `key`'s current window and return the new total. */
async function hit(key: string, windowMs: number, cost: number) {
  const secs = windowMs / 1000;
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt") VALUES (${key}, ${cost}, now() + make_interval(secs => ${secs}::double precision))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."resetAt" < now() THEN ${cost} ELSE "RateLimitBucket"."count" + ${cost} END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" < now() THEN EXCLUDED."resetAt" ELSE "RateLimitBucket"."resetAt" END
    RETURNING "count"`;
  return Number(rows[0].count);
}

/** Fixed-window limiter. `cost` lets bulk actions charge per item (e.g. 50 links = 50 units). Refused calls don't count. */
export async function rateLimit(key: string, limit: number, windowMs: number, cost = 1) {
  const n = await hit(key, windowMs, cost);
  if (n > limit) {
    await db.$executeRaw`UPDATE "RateLimitBucket" SET "count" = GREATEST("count" - ${cost}, 0) WHERE "key" = ${key}`;
    throw new ApiError(429, `Rate limit reached (${limit} per ${Math.round(windowMs / 60_000)} min). Please try again later.`);
  }
}

/**
 * Reserve one attempt atomically BEFORE doing the expensive check (e.g. bcrypt), so parallel requests can't all slip
 * under the limit. Returns a function that gives the attempt back (call it when the attempt succeeded).
 */
export async function reserveAttempt(key: string, limit: number, windowMs: number, message = "Too many failed attempts. Please wait 15 minutes and try again.") {
  const n = await hit(key, windowMs, 1);
  const release = () => db.$executeRaw`UPDATE "RateLimitBucket" SET "count" = GREATEST("count" - 1, 0) WHERE "key" = ${key}`.then(() => undefined);
  if (n > limit) {
    await release();
    throw new ApiError(429, message);
  }
  return release;
}

/** Throw 429 if `key` already has `limit` hits in its window (does not count this call). */
export async function assertUnderLimit(key: string, limit: number) {
  const b = await db.rateLimitBucket.findUnique({ where: { key } });
  if (b && b.resetAt >= new Date() && b.count >= limit) throw new ApiError(429, "Too many failed attempts. Please wait 15 minutes and try again.");
}

/** Count one hit (e.g. a failed login) against `key`. */
export async function recordHit(key: string, windowMs: number) {
  await hit(key, windowMs, 1);
}
