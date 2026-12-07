import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { createCompetitor, listCompetitors } from "@/lib/competitors/competitors";
import { competitorFields } from "@/lib/competitors/schemas";

/** GET /competitors?companyId=&inactive=1 · POST /competitors (manager+) */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  return listCompetitors(user, sp.get("companyId") || undefined, { includeInactive: sp.get("inactive") === "1" });
});

export const POST = withApi(async (req) => {
  const user = await requireUser();
  const body = await parseBody(req, z.object({ companyId: z.string().min(1), ...competitorFields }));
  return createCompetitor(user, { ...body, adCountries: body.adCountries ?? [] });
});
