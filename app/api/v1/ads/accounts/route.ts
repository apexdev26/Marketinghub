import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { createManualAdAccount, scopedAdAccounts } from "@/lib/ads/accounts";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  return scopedAdAccounts(user, req.nextUrl.searchParams.get("companyId") ?? undefined);
});

/** POST /ads/accounts — manual ad account (manager); connected accounts are linked in Settings → Integrations. */
export const POST = withApi(async (req) => {
  const user = await requireUser();
  const body = await parseBody(req, z.object({ companyId: z.string().min(1), platform: z.enum(["META", "GOOGLE"]), name: z.string().trim().min(2).max(200), currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code (e.g. USD)") }));
  return createManualAdAccount(user, body);
});
