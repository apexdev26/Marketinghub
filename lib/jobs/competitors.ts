import "server-only";
import { competitorAdsJob } from "@/lib/competitors/ads";
import { failStuckScans } from "@/lib/competitors/scan";
import { aeoTrackingJob } from "@/lib/aeo/prompts";
import { reportSchedulesJob } from "@/lib/reports/schedules";

/** Scheduled report delivery (weekly / monthly / quarterly / yearly / custom) — run hourly. */
export const reportSchedules = () => reportSchedulesJob();

/** Weekly AI-visibility checks of active AEO questions on every configured answer engine (≤ 25 questions per run). */
export const aeoTracking = () => aeoTrackingJob();

/** Daily refresh of competitors' public ads (only sources that are configured) + cleanup of interrupted site scans. */
export async function competitorSync() {
  const stuck = await failStuckScans();
  const ads = await competitorAdsJob();
  return { ads, interruptedScans: stuck.count };
}
