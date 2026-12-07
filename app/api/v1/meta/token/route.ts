import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { connectMetaToken } from "@/lib/meta/oauth";
import { isMetaProduct } from "@/lib/meta/endpoints";

/** POST /meta/token {companyId, products[], token} — connect with a Business Manager system-user token (Super Admin). */
export const POST = withApi(async (req) => {
  const user = await requireUser("integration.manage");
  await rateLimit(`mtoken:${user.id}`, 20, 60 * 60_000);
  const body = await parseBody(req, z.object({ companyId: z.string().min(1), products: z.array(z.string()).min(1), token: z.string().trim().min(20).max(1000) }));
  const r = await connectMetaToken(user.id, body.companyId, body.products.filter(isMetaProduct), body.token);
  return { connected: r.connected, missing: r.missing, name: r.name };
});
