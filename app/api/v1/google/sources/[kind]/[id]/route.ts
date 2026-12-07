import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { isGoogleSourceKind } from "@/lib/google/endpoints";
import { unlink, updateLinked } from "@/lib/google/connections";
import { updateProfile } from "@/lib/google/reviews";
import { optStr, optUrl } from "@/lib/validation";

type P = { kind: string; id: string };

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (!isGoogleSourceKind(params.kind)) throw notFound("Source type");
  if (params.kind === "gbp") {
    const body = await parseBody(req, z.object({ name: z.string().trim().min(2).max(200).optional(), address: optStr(300), phone: optStr(40), website: optUrl, category: optStr(120), description: optStr(750), mapsUrl: optUrl, isActive: z.boolean().optional() }));
    const { isActive, ...rest } = body;
    if (isActive !== undefined) await updateLinked(user, "gbp", params.id, { isActive });
    if (Object.values(rest).some((v) => v !== undefined)) await updateProfile(user, params.id, rest);
    return { ok: true };
  }
  const body = await parseBody(req, z.object({ websiteId: z.string().nullable().optional(), isActive: z.boolean().optional() }));
  await updateLinked(user, params.kind, params.id, body);
  return { ok: true };
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  const user = await requireUser("integration.manage");
  if (!isGoogleSourceKind(params.kind)) throw notFound("Source type");
  await unlink(user, params.kind, params.id);
  return { ok: true };
});
