import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listChecks, runBacklinkCheck } from "@/lib/competitors/backlinks";

/** GET /backlink-checks?companyId= · POST /backlink-checks {companyId, target} — any domain or URL (manager+, uses provider credits) */
export const GET = withApi(async (req) => listChecks(await requireUser(), req.nextUrl.searchParams.get("companyId") || undefined));

export const POST = withApi(async (req) => {
  const user = await requireUser();
  const b = await parseBody(req, z.object({ companyId: z.string().min(1), target: z.string().trim().min(3).max(2000) }));
  await rateLimit(`blcheck:${user.id}`, 30, 60 * 60_000);
  return runBacklinkCheck(user, b.companyId, b.target);
});
