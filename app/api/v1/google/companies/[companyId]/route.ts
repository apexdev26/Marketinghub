import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { companyGoogle } from "@/lib/google/connections";
import { googleConfigured, redirectUri } from "@/lib/google/oauth";

/** Google connections + linked GA4 properties, Search Console sites and Business Profile locations for a company. */
export const GET = withApi<{ companyId: string }>(async (_req, { params }) => {
  const user = await requireUser();
  return { configured: googleConfigured(), redirectUri: redirectUri(), ...(await companyGoogle(user, params.companyId)) };
});
