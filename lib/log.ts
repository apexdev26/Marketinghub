// Structured logging: one JSON object per line on stdout/stderr, ready for any log shipper (CloudWatch, Datadog,
// Loki, Google Cloud Logging…). LOG_FORMAT=pretty prints readable lines in development. No "server-only" so jobs can use it.
import { randomBytes } from "node:crypto";

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const min = ORDER[(process.env.LOG_LEVEL as Level) ?? "info"] ?? 20;
const pretty = process.env.LOG_FORMAT === "pretty";

// Never log secrets that might sit in error objects or context.
const SECRET_KEYS = /pass(word)?|secret|token|authorization|cookie|api[_-]?key|credential/i;
function scrub(v: unknown, depth = 0): unknown {
  if (depth > 4 || v == null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrub(x, depth + 1));
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SECRET_KEYS.test(k) ? "[redacted]" : scrub(x, depth + 1)]));
}

function errInfo(e: unknown) {
  if (!(e instanceof Error)) return { error: String(e) };
  return { error: e.message, errorName: e.name, stack: e.stack?.split("\n").slice(0, 8).join("\n") };
}

export function log(level: Level, msg: string, ctx: Record<string, unknown> = {}) {
  if (ORDER[level] < min) return;
  const { err, ...rest } = ctx;
  const entry = { time: new Date().toISOString(), level, msg, ...(scrub(rest) as object), ...(err !== undefined ? errInfo(err) : {}) };
  const line = pretty ? `${entry.time} ${level.toUpperCase()} ${msg} ${JSON.stringify({ ...entry, time: undefined, level: undefined, msg: undefined })}` : JSON.stringify(entry);
  (level === "error" || level === "warn" ? console.error : console.log)(line);
}

/** Short id shown to the user ("reference ab12cd34") and logged with the error, to find it in the logs. */
export const errorId = () => randomBytes(4).toString("hex");
