import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deleteGeneration, editGeneration, getGeneration } from "@/lib/ai/assistant";

type P = { id: string };

export const GET = withApi<P>(async (_req, { params }) => getGeneration(await requireUser(), params.id));

/** Edit the draft text before review (author or manager; DRAFT / REJECTED only). */
export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const { text } = await parseBody(req, z.object({ text: z.string().max(50_000) }));
  return editGeneration(user, params.id, text);
});

export const DELETE = withApi<P>(async (_req, { params }) => deleteGeneration(await requireUser(), params.id));
