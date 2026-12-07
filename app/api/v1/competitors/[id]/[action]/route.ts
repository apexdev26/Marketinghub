import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { addManualAd, syncCompetitorAdsNow } from "@/lib/competitors/ads";
import { optDate, optStr, optUrl, strList } from "@/lib/validation";

type P = { id: string; action: string };

/**
 * POST /competitors/:id/sync-ads (manager+) — pull public ads (Meta Ad Library, Google Ads Transparency Center)
 * POST /competitors/:id/ads — record an ad seen in a public library by hand
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.action === "sync-ads") {
    await rateLimit(`cads:${user.id}`, 30, 60 * 60_000);
    return syncCompetitorAdsNow(user, params.id);
  }
  if (params.action === "ads") {
    const body = await parseBody(
      req,
      z.object({
        platform: z.enum(["META", "GOOGLE"]),
        title: optStr(500),
        body: optStr(5000),
        landingUrl: optUrl,
        libraryUrl: optUrl,
        format: z.enum(["text", "image", "video"]).nullable().optional(),
        startedAt: optDate,
        endedAt: optDate,
        isActive: z.boolean().nullable().optional(),
        themes: strList.optional(),
        notes: optStr(2000),
      }),
    );
    return addManualAd(user, params.id, body);
  }
  throw notFound("Action");
});
