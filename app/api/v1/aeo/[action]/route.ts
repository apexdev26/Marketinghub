import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { assertManages, getScope } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { db } from "@/lib/db";
import { audit } from "@/lib/services/audit";
import { aeoDashboard } from "@/lib/aeo/report";
import { createPrompts, questionIdeas } from "@/lib/aeo/prompts";
import { PLATFORMS } from "@/lib/aeo/engines";
import { optId, strList } from "@/lib/validation";

type P = { action: string };
const platforms = z.array(z.enum(PLATFORMS as [string, ...string[]])).max(7).optional();

/** GET /aeo/dashboard?companyId&days&topic · GET /aeo/ideas?companyId */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const companyId = sp.get("companyId");
  if (!companyId) throw badRequest("companyId is required");
  if (params.action === "dashboard") return aeoDashboard(user, companyId, { days: Math.min(Number(sp.get("days")) || 90, 365), topic: sp.get("topic") || undefined });
  if (params.action === "ideas") return questionIdeas(user, companyId);
  throw notFound("Action");
});

/**
 * POST /aeo/prompts {companyId, prompts[] | "one per line", topic?, platforms?, websiteId?, location?}
 * POST /aeo/brand {companyId, brandTerms} — names/aliases detected in answers (manager+)
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.action === "prompts") {
    const b = await parseBody(req, z.object({ companyId: z.string().min(1), prompts: z.union([z.array(z.string().max(500)).max(200), z.string().max(50_000)]), topic: z.string().trim().max(100).nullable().optional(), platforms, websiteId: optId, location: z.string().trim().max(120).nullable().optional() }));
    const list = Array.isArray(b.prompts) ? b.prompts : b.prompts.split(/\r?\n/);
    return createPrompts(user, b.companyId, list, { topic: b.topic, platforms: b.platforms as never, websiteId: b.websiteId ?? null, location: b.location ?? null });
  }
  if (params.action === "brand") {
    const b = await parseBody(req, z.object({ companyId: z.string().min(1), brandTerms: strList }));
    assertManages(await getScope(user), b.companyId);
    await db.company.update({ where: { id: b.companyId }, data: { brandTerms: b.brandTerms.slice(0, 20) } });
    await audit({ userId: user.id, action: "aeo.brand_terms", entityType: "Company", entityId: b.companyId, companyId: b.companyId, summary: `Brand terms for AI answers: ${b.brandTerms.join(", ") || "—"}` });
    return { ok: true };
  }
  throw notFound("Action");
});
