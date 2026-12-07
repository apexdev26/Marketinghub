import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { companySchema } from "@/lib/validation";
import { archiveCompany, getCompany, updateCompany } from "@/lib/services/companies";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getCompany(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser("company.update");
  return updateCompany(user, params.id, await parseBody(req, companySchema.partial()));
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  await archiveCompany(await requireUser("company.delete"), params.id);
  return { ok: true };
});
