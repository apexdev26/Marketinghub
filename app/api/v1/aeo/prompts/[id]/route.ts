import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { promptDetail } from "@/lib/aeo/report";
import { addManualResult, deletePrompt, runChecks, updatePrompt } from "@/lib/aeo/prompts";
import { PLATFORMS } from "@/lib/aeo/engines";
import { optDate } from "@/lib/validation";

type P = { id: string };
const platform = z.enum(PLATFORMS as [string, ...string[]]);

export const GET = withApi<P>(async (_req, { params }) => promptDetail(await requireUser(), params.id));

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const b = await parseBody(req, z.object({ prompt: z.string().trim().min(5).max(500).optional(), topic: z.string().trim().max(100).nullable().optional(), platforms: z.array(platform).max(7).optional(), isActive: z.boolean().optional(), notes: z.string().max(2000).nullable().optional(), location: z.string().trim().max(120).nullable().optional() }));
  return updatePrompt(user, params.id, { ...b, platforms: b.platforms as never });
});

export const DELETE = withApi<P>(async (_req, { params }) => deletePrompt(await requireUser(), params.id));

/**
 * POST /aeo/prompts/:id?action=check {platforms?}   — ask the engines now (manager+, billed per engine)
 * POST /aeo/prompts/:id?action=result {platform, answer?, citationUrls?, checkedAt?, brandMentioned?, cited?} — manual
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const action = req.nextUrl.searchParams.get("action");
  if (action === "check") {
    const b = await parseBody(req, z.object({ platforms: z.array(platform).max(7).optional() }));
    await rateLimit(`aeocheck:${user.id}`, 40, 60 * 60_000);
    return runChecks(user, params.id, b.platforms as never);
  }
  if (action === "result") {
    const b = await parseBody(req, z.object({ platform, answer: z.string().max(20_000).nullable().optional(), citationUrls: z.union([z.array(z.string().max(2000)).max(50), z.string().max(50_000)]).optional(), checkedAt: optDate, brandMentioned: z.boolean().nullable().optional(), cited: z.boolean().nullable().optional() }));
    const urls = typeof b.citationUrls === "string" ? b.citationUrls.split(/[\s,]+/).filter(Boolean) : b.citationUrls;
    return addManualResult(user, params.id, { ...b, platform: b.platform as never, citationUrls: urls });
  }
  throw notFound("Action");
});
