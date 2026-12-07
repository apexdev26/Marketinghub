import { withApi, parseBody, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { projectSchema } from "@/lib/validation";
import { createProject, listProjects } from "@/lib/services/projects";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const { page, pageSize, skip, take } = pageParams(sp);
  const r = await listProjects(user, { q: sp.get("q") ?? undefined, companyId: sp.get("companyId") ?? undefined, status: sp.get("status") ?? undefined, skip, take });
  return { ...r, page, pageSize };
});

export const POST = withApi(async (req) => {
  const user = await requireUser("project.manage");
  return createProject(user, await parseBody(req, projectSchema));
});
