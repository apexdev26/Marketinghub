import { z } from "zod";
import { withApi, parseBody, pageNum } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { addProspects, deleteCheck, getCheck, importBacklinkCheck, linkGap } from "@/lib/competitors/backlinks";
import { readUploadRows } from "@/lib/competitors/upload";
import { optId } from "@/lib/validation";

type P = { id: string };

/**
 * GET /backlink-checks/:id?q=&follow=dofollow|nofollow&state=new|lost|live&domain=&skip=&take=
 * GET /backlink-checks/gap?companyId=&ours=&competitors=a.com,b.com   — link gap (competitor backlink discovery)
 */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  if (params.id === "gap") {
    const companyId = sp.get("companyId");
    const ours = sp.get("ours");
    if (!companyId || !ours) throw badRequest("companyId and ours are required");
    return linkGap(user, companyId, ours, (sp.get("competitors") ?? "").split(",").filter(Boolean));
  }
  const follow = sp.get("follow");
  const state = sp.get("state");
  return getCheck(user, params.id, {
    q: sp.get("q") ?? undefined,
    follow: follow === "dofollow" || follow === "nofollow" ? follow : undefined,
    state: state === "new" || state === "lost" || state === "live" ? state : undefined,
    domain: sp.get("domain") ?? undefined,
    take: pageNum(sp.get("take"), 500),
    skip: pageNum(sp.get("skip")),
  });
});

/**
 * POST /backlink-checks/import?companyId=&target=&tool=   — Ahrefs/Semrush/Majestic backlink export (MANUAL)
 * POST /backlink-checks/prospects {companyId, websiteId, domains[]} — link-gap domains → outreach prospects
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.id === "import") {
    const sp = req.nextUrl.searchParams;
    const companyId = sp.get("companyId");
    const target = sp.get("target");
    if (!companyId || !target) throw badRequest("companyId and target are required");
    assertCompany(await getScope(user), companyId); // authorise before reading the upload
    const { rows, dryRun } = await readUploadRows(req);
    return importBacklinkCheck(user, companyId, { target, tool: sp.get("tool") ?? "Import" }, rows, dryRun);
  }
  if (params.id === "prospects") {
    const b = await parseBody(req, z.object({ companyId: z.string().min(1), websiteId: optId, domains: z.array(z.string().trim().min(3).max(300)).min(1).max(1000) }));
    return addProspects(user, b.companyId, b.websiteId ?? null, b.domains);
  }
  throw notFound("Action");
});

export const DELETE = withApi<P>(async (_req, { params }) => deleteCheck(await requireUser(), params.id));
