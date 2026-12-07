import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { setCompanyMembers } from "@/lib/services/companies";

export const PUT = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser("company.members");
  const { userIds } = await parseBody(req, z.object({ userIds: z.array(z.string()).max(1000) }));
  await setCompanyMembers(user, params.id, userIds);
  return { ok: true };
});
