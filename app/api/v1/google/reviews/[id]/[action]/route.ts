import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { assignReview, decide, markPosted, publish, saveDraft } from "@/lib/google/reviews";

type P = { id: string; action: string };

/**
 * Review actions:  POST /google/reviews/:reviewId/assign {assigneeId} · /draft {body} · /submit {body}
 * Reply actions:   POST /google/reviews/:replyId/approve {note?} · /reject {note} · /publish · /posted
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  switch (params.action) {
    case "assign": {
      const { assigneeId } = await parseBody(req, z.object({ assigneeId: z.string().nullable() }));
      await assignReview(user, params.id, assigneeId);
      return { ok: true };
    }
    case "draft":
    case "submit": {
      const { body } = await parseBody(req, z.object({ body: z.string().max(4096) }));
      return saveDraft(user, params.id, body, params.action === "submit");
    }
    case "approve":
    case "reject": {
      const { note } = await parseBody(req, z.object({ note: z.string().max(2000).nullable().optional() }));
      return decide(user, params.id, params.action === "approve" ? "APPROVE" : "REJECT", note);
    }
    case "publish":
      return publish(user, params.id);
    case "posted":
      await markPosted(user, params.id);
      return { ok: true };
  }
  throw notFound("Action");
});
