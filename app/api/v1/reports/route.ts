import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { CATEGORIES, SCOPES, SECTION_KEYS, SECTIONS } from "@/lib/reports/catalogue";
import { createReport, listReports } from "@/lib/reports/generate";
import { PERIOD_KINDS } from "@/lib/reports/period";
import { optDate, optId } from "@/lib/validation";

/** GET /reports?companyId&type (+ catalogue=1) · POST /reports {scopeType, companyId?, scopeId?, type, periodKind, from?, to?, sections?} */
export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  if (sp.get("catalogue") === "1") return { categories: CATEGORIES, sections: SECTION_KEYS.map((k) => ({ key: k, ...SECTIONS[k] })), scopes: SCOPES, periods: PERIOD_KINDS };
  return listReports(user, { companyId: sp.get("companyId") || undefined, type: sp.get("type") || undefined, take: Number(sp.get("take")) || undefined });
});

export const POST = withApi(async (req) => {
  const user = await requireUser();
  const b = await parseBody(
    req,
    z.object({
      scopeType: z.enum(["company", "website", "project", "campaign", "employee", "all"]),
      companyId: optId,
      scopeId: z.string().trim().max(200).nullable().optional(),
      type: z.string().min(1).max(40),
      periodKind: z.enum(PERIOD_KINDS),
      from: optDate,
      to: optDate,
      sections: z.array(z.enum(SECTION_KEYS as [string, ...string[]])).max(20).optional(),
    }),
  );
  await rateLimit(`report:${user.id}`, 120, 60 * 60_000);
  const r = await createReport(user, { ...b, sections: b.sections as never });
  return { id: r.id };
});
