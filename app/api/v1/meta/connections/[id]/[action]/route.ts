import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { discoverMeta, linkMeta } from "@/lib/meta/connections";
import { disconnectMeta } from "@/lib/meta/oauth";

type P = { id: string; action: string };

/** GET /meta/connections/:id/discover — pages / ad accounts available to this Meta login (Super Admin). */
export const GET = withApi<P>(async (_req, { params }) => {
  const user = await requireUser("integration.manage");
  if (params.action !== "discover") throw notFound("Action");
  await rateLimit(`mdiscover:${user.id}`, 60, 60 * 60_000);
  return discoverMeta(user, params.id);
});

/** POST link {externalId} · POST disconnect */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser("integration.manage");
  if (params.action === "link") {
    const body = await parseBody(req, z.object({ externalId: z.string().min(1).max(200) }));
    return linkMeta(user, params.id, body.externalId);
  }
  if (params.action === "disconnect") {
    await disconnectMeta(user.id, params.id);
    return { ok: true };
  }
  throw notFound("Action");
});
