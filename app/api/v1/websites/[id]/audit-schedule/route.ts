import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { setAuditSchedule } from "@/lib/seo/actions";

export const PUT = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser("website.manage");
  const { frequency, maxPages } = await parseBody(req, z.object({ frequency: z.enum(["NONE", "WEEKLY", "MONTHLY"]), maxPages: z.coerce.number().int().min(1).max(500).optional() }));
  await setAuditSchedule(user, params.id, frequency, maxPages);
  return { ok: true };
});
