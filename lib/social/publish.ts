import "server-only";
import type { SocialAccount, SocialMedia, SocialPlatform, SocialPost } from "@prisma/client";
import { decrypt } from "@/lib/crypto";
import { storage } from "@/lib/storage";
import { M } from "@/lib/meta/endpoints";
import { MetaError, metaFetch } from "@/lib/meta/oauth";
import { composeMessage } from "@/lib/meta/mappers";

export type PublishResult = { externalId: string; permalink: string | null };
type Publisher = (acc: SocialAccount, post: SocialPost, media: SocialMedia[]) => Promise<PublishResult>;

export const isVideo = (mime: string) => mime.startsWith("video/");
export const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp)$/;
export const VIDEO_MIME = /^video\/(mp4|quicktime|webm)$/;

/** Media rules shared by the editor and the publisher (Facebook: up to 10 photos, or exactly one video). */
export function mediaProblem(media: { mimeType: string }[]) {
  const videos = media.filter((m) => isVideo(m.mimeType)).length;
  if (videos > 1) return "A post can contain only one video";
  if (videos && media.length > 1) return "Photos and a video can't be combined in one post";
  if (media.length > 10) return "A post can contain at most 10 photos";
  return null;
}

async function blobOf(m: SocialMedia) {
  const buf = await storage().get(m.key);
  return new Blob([new Uint8Array(buf)], { type: m.mimeType });
}

/** Resolve a page video's feed post id. Page video posts are `{pageId}_{videoId}` when Meta hasn't exposed `post_id` yet. */
async function videoPostId(token: string, page: string, videoId: string) {
  try {
    const r = await metaFetch<{ post_id?: string }>(token, `/${videoId}`, { params: { fields: "post_id" } });
    if (r.post_id) return r.post_id.includes("_") ? r.post_id : `${page}_${r.post_id}`;
  } catch {
    /* still processing — fall back below */
  }
  return `${page}_${videoId}`;
}

/** Best-effort removal of photos uploaded unpublished for a multi-photo post that then failed. */
async function cleanupPhotos(token: string, ids: string[]) {
  for (const id of ids) await metaFetch(token, `/${id}`, { method: "DELETE" }).catch(() => undefined);
}

/** Facebook Page publishing via the Graph API with the page's own token. Never retried automatically (no duplicates). */
const facebook: Publisher = async (acc, post, media) => {
  if (!acc.pageToken || !acc.externalId) throw new Error("This page is not connected — reconnect Meta and re-link the page");
  const token = decrypt(acc.pageToken);
  const page = acc.externalId;
  const problem = mediaProblem(media);
  if (problem) throw new Error(problem);
  let message = composeMessage(post.caption, post.hashtags);
  let externalId: string;
  if (!media.length) {
    if (!message && !post.link) throw new Error("Nothing to publish — add a caption, link or media");
    externalId = (await metaFetch<{ id: string }>(token, `/${page}/feed`, { method: "POST", params: { message: message || undefined, link: post.link ?? undefined } })).id;
  } else {
    if (post.link) message = [message, post.link].filter(Boolean).join("\n\n"); // link previews can't be combined with media
    if (isVideo(media[0].mimeType)) {
      const form = new FormData();
      form.set("source", await blobOf(media[0]), media[0].fileName);
      if (message) form.set("description", message);
      if (post.title) form.set("title", post.title);
      // /videos returns the VIDEO id; the feed post (what sync and insights use) is `post_id` on the video.
      const videoId = (await metaFetch<{ id: string }>(token, `/${page}/videos`, { form }, M.video)).id;
      externalId = await videoPostId(token, page, videoId);
    } else if (media.length === 1) {
      const form = new FormData();
      form.set("source", await blobOf(media[0]), media[0].fileName);
      if (message) form.set("caption", message);
      form.set("published", "true");
      const r = await metaFetch<{ id: string; post_id?: string }>(token, `/${page}/photos`, { form });
      externalId = r.post_id ?? r.id;
    } else {
      // Multi-photo: upload each photo unpublished, then one feed post that attaches them all.
      const ids: string[] = [];
      try {
        for (const m of media) {
          const form = new FormData();
          form.set("source", await blobOf(m), m.fileName);
          form.set("published", "false");
          ids.push((await metaFetch<{ id: string }>(token, `/${page}/photos`, { form })).id);
        }
        const params: Record<string, string> = {};
        if (message) params.message = message;
        ids.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
        externalId = (await metaFetch<{ id: string }>(token, `/${page}/feed`, { method: "POST", params })).id;
      } catch (e) {
        // Only a definite API rejection is cleaned up; after a timeout the feed post may exist and use these photos.
        if (e instanceof MetaError) await cleanupPhotos(token, ids);
        throw e;
      }
    }
  }
  let permalink: string | null = null;
  try {
    const r = await metaFetch<{ permalink_url?: string }>(token, `/${externalId}`, { params: { fields: "permalink_url" } });
    permalink = r.permalink_url ? (r.permalink_url.startsWith("http") ? r.permalink_url : `https://www.facebook.com${r.permalink_url}`) : null;
  } catch {
    /* the post exists; the link is optional */
  }
  return { externalId, permalink };
};

/** Platforms with API publishing. Instagram is architecture-ready: add its publisher here (container → publish). */
export const PUBLISHERS: Partial<Record<SocialPlatform, Publisher>> = { FACEBOOK: facebook };

/** True when the post can be published through an API (connected account with a publisher). */
export const canAutoPublish = (acc: Pick<SocialAccount, "platform" | "integrationId" | "pageToken" | "isActive" | "source">) => !!PUBLISHERS[acc.platform] && acc.source === "API" && !!acc.integrationId && !!acc.pageToken && acc.isActive;

/** Remove a published post from the page (Graph DELETE). */
export async function deleteRemote(acc: SocialAccount, externalId: string) {
  if (acc.platform !== "FACEBOOK" || !acc.pageToken) throw new Error("Removing posts is only available for connected Facebook pages");
  try {
    await metaFetch(decrypt(acc.pageToken), `/${externalId}`, { method: "DELETE" });
  } catch (e) {
    // Already gone on Facebook → treat as removed.
    if (!(e instanceof MetaError && (e.code === 100 || e.status === 404))) throw e;
  }
}
