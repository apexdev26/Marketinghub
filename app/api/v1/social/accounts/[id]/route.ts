import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deleteAccount, updateAccount } from "@/lib/social/accounts";
import { optUrl } from "@/lib/validation";

type P = { id: string };

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const body = await parseBody(req, z.object({ name: z.string().trim().min(2).max(200).optional(), url: optUrl, isActive: z.boolean().optional() }));
  await updateAccount(user, params.id, body);
  return { ok: true };
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  const user = await requireUser();
  await deleteAccount(user, params.id);
  return { ok: true };
});
