import { z } from "zod";
import { withApi, parseBody, rateLimit, parseForm } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { ApiError, badRequest, notFound } from "@/lib/errors";
import { newKey, storage } from "@/lib/storage";
import { addMedia, assertCanEditMedia, markPublished, publishNow, reviewPost, setManualMetrics, submitPost, unschedulePost, withdrawPost } from "@/lib/social/posts";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, metricsSchema, sniffMedia } from "@/lib/social/validation";
import { optDate, optUrl } from "@/lib/validation";

type P = { id: string; action: string };

export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const id = params.id;
  switch (params.action) {
    case "submit":
      return submitPost(user, id);
    case "withdraw":
      return withdrawPost(user, id);
    case "approve":
    case "reject": {
      const { note, submittedAt } = await parseBody(req, z.object({ note: z.string().trim().max(2000).nullable().optional(), submittedAt: z.string().datetime().nullable().optional() }));
      return reviewPost(user, id, params.action, note, submittedAt ? new Date(submittedAt) : undefined);
    }
    case "publish":
      await rateLimit(`spublish:${user.id}`, 60, 60 * 60_000);
      return publishNow(user, id);
    case "unschedule":
      return unschedulePost(user, id);
    case "mark-published": {
      const body = await parseBody(req, z.object({ permalink: optUrl, publishedAt: optDate }));
      return markPublished(user, id, body);
    }
    case "metrics":
      return setManualMetrics(user, id, await parseBody(req, metricsSchema));
    case "media": {
      await assertCanEditMedia(user, id); // authorise before reading the upload
      await rateLimit(`smedia:${user.id}`, 120, 60 * 60_000);
      if (Number(req.headers.get("content-length") ?? 0) > MAX_VIDEO_BYTES + 1024 * 1024) throw new ApiError(413, "File is larger than 100 MB");
      const form = await parseForm(req);
      const file = form.get("file");
      if (!(file instanceof File) || !file.size) throw badRequest("No file received");
      const buf = new Uint8Array(await file.arrayBuffer());
      const mime = sniffMedia(buf);
      if (!mime) throw badRequest("Only JPG, PNG, GIF, WebP images or MP4, MOV, WebM videos can be attached");
      const max = mime.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
      if (file.size > max) throw badRequest(`${mime.startsWith("video/") ? "Videos" : "Images"} can be at most ${max / 1024 / 1024} MB`);
      const key = newKey(`social/${id}`, file.name);
      await storage().put(key, Buffer.from(buf), mime);
      try {
        return await addMedia(user, id, { key, fileName: file.name.slice(0, 200), mimeType: mime, size: file.size });
      } catch (e) {
        await storage().remove(key);
        throw e;
      }
    }
  }
  throw notFound("Action");
});
