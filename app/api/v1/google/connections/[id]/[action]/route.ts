import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { discover, linkItem } from "@/lib/google/connections";
import { disconnectGoogle } from "@/lib/google/oauth";

type P = { id: string; action: string };

/** GET /google/connections/:id/discover — properties/sites/locations available to this Google login (Super Admin). */
export const GET = withApi<P>(async (_req, { params }) => {
  const user = await requireUser("integration.manage");
  if (params.action !== "discover") throw notFound("Action");
  await rateLimit(`gdiscover:${user.id}`, 60, 60 * 60_000);
  return discover(user, params.id);
});

/** POST link {externalId, websiteId?} · POST disconnect */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser("integration.manage");
  if (params.action === "link") {
    const body = await parseBody(req, z.object({ externalId: z.string().min(1).max(500), websiteId: z.string().nullable().optional() }));
    return linkItem(user, params.id, body);
  }
  if (params.action === "disconnect") {
    await disconnectGoogle(user.id, params.id); // validates it's a company Google connection
    return { ok: true };
  }
  throw notFound("Action");
});
