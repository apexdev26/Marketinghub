import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { createManualAccount, scopedSocialAccounts } from "@/lib/social/accounts";
import { manualAccountSchema } from "@/lib/social/validation";

/** GET /social/accounts?companyId= — accounts in scope (no tokens). */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  return scopedSocialAccounts(user, req.nextUrl.searchParams.get("companyId") ?? undefined);
});

/** POST /social/accounts — manual account (manager). Facebook Pages are linked in Settings → Integrations → Meta. */
export const POST = withApi(async (req) => {
  const user = await requireUser();
  return createManualAccount(user, await parseBody(req, manualAccountSchema));
});
