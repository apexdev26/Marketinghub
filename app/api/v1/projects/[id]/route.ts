import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { projectSchema } from "@/lib/validation";
import { archiveProject, getProject, updateProject } from "@/lib/services/projects";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getProject(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser("project.manage");
  return updateProject(user, params.id, await parseBody(req, projectSchema.partial()));
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  await archiveProject(await requireUser("project.manage"), params.id);
  return { ok: true };
});
