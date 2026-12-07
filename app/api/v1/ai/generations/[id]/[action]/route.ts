import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { applyGeneration, reviewGeneration, submitGeneration, withdrawGeneration } from "@/lib/ai/assistant";
import { optDate, optId } from "@/lib/validation";

type P = { id: string; action: string };

/** POST /ai/generations/:id/submit|withdraw|approve|reject|apply */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  switch (params.action) {
    case "submit":
      return submitGeneration(user, params.id);
    case "withdraw":
      return withdrawGeneration(user, params.id);
    case "approve":
    case "reject": {
      const b = await parseBody(req, z.object({ note: z.string().trim().max(2000).nullable().optional(), submittedAt: z.string().datetime().nullable().optional() }));
      return reviewGeneration(user, params.id, params.action, b.note, b.submittedAt ? new Date(b.submittedAt) : undefined);
    }
    case "apply": {
      const b = await parseBody(
        req,
        z.object({
          kind: z.enum(["page_title", "page_meta", "task", "social_post", "aeo_prompts", "keywords", "review_reply"]),
          pageId: optId,
          value: z.string().max(5000).optional(),
          values: z.array(z.string().max(500)).max(100).optional(),
          accountId: optId,
          assigneeId: optId,
          projectId: optId,
          websiteId: optId,
          dueDate: optDate,
          title: z.string().trim().max(200).optional(),
        }),
      );
      return applyGeneration(user, params.id, { ...b, pageId: b.pageId ?? undefined, accountId: b.accountId ?? undefined });
    }
  }
  throw notFound("Action");
});
