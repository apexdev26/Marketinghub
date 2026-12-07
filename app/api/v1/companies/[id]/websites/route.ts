import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { websiteSchema } from "@/lib/validation";
import { createWebsite, listWebsites } from "@/lib/services/companies";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => listWebsites(await requireUser(), params.id));

export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser("website.manage");
  return createWebsite(user, params.id, await parseBody(req, websiteSchema));
});
