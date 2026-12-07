import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deletePost, getPost, updatePost } from "@/lib/social/posts";
import { postUpdateSchema } from "@/lib/social/validation";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getPost(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  return updatePost(user, params.id, await parseBody(req, postUpdateSchema));
});

/** DELETE /social/posts/:id[?remote=1] — remote=1 also deletes a published post on the page (manager). */
export const DELETE = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  return deletePost(user, params.id, req.nextUrl.searchParams.get("remote") === "1");
});
