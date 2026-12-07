import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { mediaFile, removeMedia } from "@/lib/social/posts";

type P = { id: string };

/** Streams a post's image/video to users who can see the post's company. */
export const GET = withApi<P>(async (_req, { params }) => {
  const user = await requireUser();
  const { meta, data } = await mediaFile(user, params.id);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": meta.mimeType, // sniffed from the bytes at upload
      "Content-Disposition": `inline; filename="${encodeURIComponent(meta.fileName)}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=300",
    },
  });
});

export const DELETE = withApi<P>(async (_req, { params }) => removeMedia(await requireUser(), params.id));
