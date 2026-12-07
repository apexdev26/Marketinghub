import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { companyMeta } from "@/lib/meta/connections";

/** GET /meta/companies/:companyId — the company's Meta connections, pages and ad accounts (no secrets). */
export const GET = withApi<{ companyId: string }>(async (_req, { params }) => companyMeta(await requireUser("integration.view"), params.companyId));
