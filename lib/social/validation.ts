import { z } from "zod";
import { optStr, optUrl } from "@/lib/validation";

export const PLATFORMS = ["FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "YOUTUBE"] as const;
export const POST_STATUSES = ["DRAFT", "PENDING_APPROVAL", "REJECTED", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "FAILED"] as const;

/** ISO date-time; "" clears it. Scheduling in the past is rejected (a 5-minute grace for clock skew). */
const futureTime = z.preprocess(
  (v) => (v === "" ? null : v),
  z
    .string()
    .datetime({ offset: true, message: "Use a valid date and time" })
    .transform((s) => new Date(s))
    .refine((d) => d.getTime() > Date.now() - 5 * 60_000, "Choose a time in the future")
    .refine((d) => d.getTime() < Date.now() + 366 * 864e5, "Schedule at most a year ahead")
    .nullable()
    .optional(),
);

const hashtags = z.preprocess(
  (v) => (typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : v),
  z.array(z.string().trim().min(1).max(100).regex(/^#?[\p{L}\p{N}_]+$/u, "Hashtags can only contain letters, numbers and _")).max(30).optional(),
);

export const postSchema = z.object({
  accountId: z.string().min(1),
  title: optStr(200),
  caption: optStr(63_000),
  hashtags,
  link: optUrl,
  scheduledAt: futureTime,
  assigneeId: z.preprocess((v) => (v === "" ? null : v), z.string().min(1).nullable().optional()),
});
export const postUpdateSchema = postSchema.partial();

const count = z.preprocess((v) => (v === "" ? null : v), z.number().int().min(0).max(1e10).nullable().optional());
export const metricsSchema = z.object({ reach: count, impressions: count, reactions: count, comments: count, shares: count, clicks: count, videoViews: count });

export const manualAccountSchema = z.object({ companyId: z.string().min(1), platform: z.enum(PLATFORMS), name: z.string().trim().min(2).max(200), url: optUrl });

/** Identify an upload by its bytes (the browser-supplied type is not trusted). */
export function sniffMedia(buf: Uint8Array): string | null {
  const hex = (a: number, b: number) => Buffer.from(buf.subarray(a, b)).toString("hex");
  const ascii = (a: number, b: number) => Buffer.from(buf.subarray(a, b)).toString("latin1");
  if (hex(0, 8) === "89504e470d0a1a0a") return "image/png";
  if (hex(0, 3) === "ffd8ff") return "image/jpeg";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp") return ascii(8, 10) === "qt" ? "video/quicktime" : "video/mp4";
  if (hex(0, 4) === "1a45dfa3") return "video/webm";
  return null;
}
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// Uploads are buffered in memory, so videos are capped at 100 MB (middleware.ts / next.config.ts allow that body size).
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
