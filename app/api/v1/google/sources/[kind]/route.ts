import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { createManualSource } from "@/lib/google/manual";
import { createManualProfile } from "@/lib/google/reviews";
import { optStr, optUrl } from "@/lib/validation";

/** POST /google/sources/ga4|gsc|gbp — create a manual (non-API) data source / Business Profile. */
export const POST = withApi<{ kind: string }>(async (req, { params }) => {
  const user = await requireUser();
  if (params.kind === "ga4" || params.kind === "gsc") {
    const body = await parseBody(req, z.object({ companyId: z.string(), name: z.string().trim().min(2).max(200), websiteId: z.string().nullable().optional() }));
    return createManualSource(user, params.kind, body);
  }
  if (params.kind === "gbp") {
    const body = await parseBody(req, z.object({ companyId: z.string(), name: z.string().trim().min(2).max(200), address: optStr(300), phone: optStr(40), website: optUrl, category: optStr(120), description: optStr(750), mapsUrl: optUrl }));
    return createManualProfile(user, body);
  }
  throw notFound("Source type");
});
