import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { reviewSchema } from "@/lib/validation";
import { reviewTask } from "@/lib/services/tasks";

export const POST = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser("task.approve");
  const { decision, note } = await parseBody(req, reviewSchema);
  await reviewTask(user, params.id, decision, note);
  return { ok: true };
});
