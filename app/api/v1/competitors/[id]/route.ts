import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deleteCompetitor, getCompetitor, updateCompetitor } from "@/lib/competitors/competitors";
import { competitorFields } from "@/lib/competitors/schemas";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getCompetitor(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const body = await parseBody(req, z.object({ ...competitorFields, isActive: z.boolean().optional() }).partial());
  return updateCompetitor(user, params.id, body);
});

export const DELETE = withApi<P>(async (_req, { params }) => deleteCompetitor(await requireUser(), params.id));
