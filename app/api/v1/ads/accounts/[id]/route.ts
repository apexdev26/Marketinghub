import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deleteAdAccount, updateAdAccount } from "@/lib/ads/accounts";
import { optNum } from "@/lib/validation";

type P = { id: string };

/** PATCH {monthlyBudget?, isActive?, name? (manual only)} — managers. */
export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const body = await parseBody(req, z.object({ monthlyBudget: optNum(0, 1e10), isActive: z.boolean().optional(), name: z.string().trim().min(2).max(200).optional() }));
  await updateAdAccount(user, params.id, body);
  return { ok: true };
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  await deleteAdAccount(await requireUser(), params.id);
  return { ok: true };
});
