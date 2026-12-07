import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

const SENSITIVE = new Set(["passwordHash", "twoFactorSecret", "encrypted", "tokenHash", "pageToken", "access_token", "token", "refreshToken", "accessToken"]);

function clean(v: unknown): Prisma.InputJsonValue | undefined {
  if (v == null) return undefined;
  return JSON.parse(
    JSON.stringify(v, (k, val) => (SENSITIVE.has(k) ? "[redacted]" : val)),
  ) as Prisma.InputJsonValue;
}

/** Only keep keys whose values changed (for compact before/after). */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    const bv = before[k];
    const av = after[k];
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      b[k] = bv;
      a[k] = av;
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

export async function audit(entry: {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  companyId?: string | null;
  projectId?: string | null;
  before?: unknown;
  after?: unknown;
}) {
  try {
    await db.activityLog.create({
      data: { ...entry, before: clean(entry.before), after: clean(entry.after) },
    });
  } catch (e) {
    console.error("[audit] failed to write", e);
  }
}
