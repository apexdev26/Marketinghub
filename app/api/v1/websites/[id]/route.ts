import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { websiteSchema } from "@/lib/validation";
import { deleteWebsite, updateWebsite } from "@/lib/services/companies";

type P = { id: string };

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser("website.manage");
  return updateWebsite(user, params.id, await parseBody(req, websiteSchema.partial()));
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  await deleteWebsite(await requireUser("website.manage"), params.id);
  return { ok: true };
});
