import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { commentSchema } from "@/lib/validation";
import { addComment } from "@/lib/services/tasks";

export const POST = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser();
  const { body, isWorkNote } = await parseBody(req, commentSchema);
  return addComment(user, params.id, body, isWorkNote);
});
