import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { taskUpdateSchema } from "@/lib/validation";
import { deleteTask, getTask, updateTask } from "@/lib/services/tasks";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getTask(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  return updateTask(user, params.id, await parseBody(req, taskUpdateSchema));
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  await deleteTask(await requireUser("task.delete"), params.id);
  return { ok: true };
});
