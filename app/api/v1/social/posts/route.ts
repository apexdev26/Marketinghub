import { withApi, parseBody, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { createPost, listPosts } from "@/lib/social/posts";
import { postSchema } from "@/lib/social/validation";

const day = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : undefined);

/** GET /social/posts?companyId&accountId&status=a,b&assigneeId=me|none|id&from=YYYY-MM-DD&to=YYYY-MM-DD&q */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const { skip, take } = pageParams(sp, 50);
  return listPosts(user, { companyId: sp.get("companyId") ?? undefined, accountId: sp.get("accountId") ?? undefined, status: sp.get("status") ?? undefined, assigneeId: sp.get("assigneeId") ?? undefined, origin: sp.get("origin") ?? undefined, q: sp.get("q") ?? undefined, from: day(sp.get("from")), to: day(sp.get("to")), skip, take });
});

export const POST = withApi(async (req) => {
  const user = await requireUser();
  return createPost(user, await parseBody(req, postSchema));
});
