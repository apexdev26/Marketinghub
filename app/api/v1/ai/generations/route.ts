import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listGenerations, runTask } from "@/lib/ai/assistant";
import { readyProviders } from "@/lib/ai/config";
import { ASSISTANTS, TASKS } from "@/lib/ai/tasks";

/**
 * GET /ai/generations?companyId&assistant&status&mine=1&q  (+ ?catalogue=1 → assistants, tasks, configured providers)
 * POST /ai/generations {companyId, task, inputs, provider?} → a DRAFT (any team member of the company)
 */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  if (sp.catalogue === "1") return { assistants: ASSISTANTS, tasks: TASKS.map(({ build: _b, ...t }) => t), providers: (await readyProviders()).filter((p) => p.key !== "perplexity") };
  return listGenerations(user, { companyId: sp.companyId || undefined, assistant: sp.assistant || undefined, status: sp.status || undefined, mine: sp.mine === "1", q: sp.q || undefined, take: Number(sp.take) || undefined, skip: Number(sp.skip) || undefined });
});

const FIELD = z.string().trim().max(12000).optional();

export const POST = withApi(async (req) => {
  const user = await requireUser();
  const b = await parseBody(
    req,
    z.object({
      companyId: z.string().min(1),
      task: z.string().min(1).max(60),
      provider: z.string().max(20).nullable().optional(),
      inputs: z.object({ pageId: FIELD, url: z.string().trim().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "http(s) only").optional().or(z.literal("")), websiteId: FIELD, competitorId: FIELD, promptId: FIELD, reviewId: FIELD, topic: z.string().trim().max(300).optional(), keyword: z.string().trim().max(200).optional(), text: FIELD, audience: z.string().trim().max(300).optional(), tone: z.string().trim().max(200).optional(), platform: z.string().trim().max(60).optional(), days: z.string().regex(/^\d{1,3}$/).optional(), count: z.string().regex(/^\d{1,2}$/).optional() }).default({}),
    }),
  );
  await rateLimit(`aigen:${user.id}`, 60, 60 * 60_000);
  const inputs = Object.fromEntries(Object.entries(b.inputs).filter(([, v]) => v !== undefined && v !== ""));
  return runTask(user, { companyId: b.companyId, task: b.task, provider: b.provider, inputs });
});
