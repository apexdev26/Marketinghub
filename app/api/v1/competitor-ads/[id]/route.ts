import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deleteAd, updateAd } from "@/lib/competitors/ads";
import { optDate, optStr, optUrl, strList } from "@/lib/validation";

type P = { id: string };

/** PATCH: themes/notes/landing page on any ad; content fields on manually recorded ads only. DELETE: manual ads. */
export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const b = await parseBody(
    req,
    z.object({
      themes: strList.optional(),
      notes: optStr(2000),
      landingUrl: optUrl,
      title: optStr(500),
      body: optStr(5000),
      libraryUrl: optUrl,
      format: z.enum(["text", "image", "video"]).nullable().optional(),
      startedAt: optDate,
      endedAt: optDate,
      isActive: z.boolean().nullable().optional(),
    }),
  );
  return updateAd(user, params.id, b);
});

export const DELETE = withApi<P>(async (_req, { params }) => deleteAd(await requireUser(), params.id));
