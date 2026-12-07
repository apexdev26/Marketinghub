import { z } from "zod";
import { withApi, parseBody, rateLimit, pageNum } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { assertCompanyDomain } from "@/lib/competitors/competitors";
import { competitorDashboard, gapReport, trackGapKeywords } from "@/lib/competitors/compare";
import { GAP_TYPES, type GapType } from "@/lib/competitors/gap-core";
import { OVERVIEW_PROVIDERS } from "@/lib/competitors/seo-apis";
import { addManualSnapshot, domainKeywords, domainPages, importDomainKeywords, refreshDomain, RESEARCH_PARTS, snapshotHistory } from "@/lib/competitors/research";
import { latestScan, startSiteScan } from "@/lib/competitors/scan";
import { readUploadRows } from "@/lib/competitors/upload";
import { optDate, optId, optNum, optStr } from "@/lib/validation";

type P = { action: string };
const req1 = (v: string | null, name: string) => {
  if (!v) throw badRequest(`${name} is required`);
  return v;
};

/**
 * GET  /competitor-research/dashboard?companyId=&websiteId=
 * GET  /competitor-research/gap?companyId=&ours=&competitors=a.com,b.com&type=&q=&minVolume=
 * GET  /competitor-research/keywords|pages|snapshots|scan?companyId=&domain=
 */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const companyId = req1(sp.get("companyId"), "companyId");
  switch (params.action) {
    case "dashboard":
      return competitorDashboard(user, companyId, sp.get("websiteId"));
    case "gap": {
      const type = sp.get("type");
      return gapReport(user, companyId, req1(sp.get("ours"), "ours"), (sp.get("competitors") ?? "").split(",").filter(Boolean), {
        type: GAP_TYPES.some((t) => t.key === type) ? (type as GapType) : undefined,
        q: sp.get("q") ?? undefined,
        minVolume: Number(sp.get("minVolume")) || undefined,
      });
    }
    case "keywords":
      return domainKeywords(user, companyId, req1(sp.get("domain"), "domain"), { q: sp.get("q") ?? undefined, maxPosition: Number(sp.get("maxPosition")) || undefined, take: pageNum(sp.get("take"), 500), skip: pageNum(sp.get("skip")) });
    case "pages":
      return domainPages(user, companyId, req1(sp.get("domain"), "domain"));
    case "snapshots":
      return snapshotHistory(user, companyId, req1(sp.get("domain"), "domain"));
    case "scan":
      return latestScan(user, companyId, req1(sp.get("domain"), "domain"));
  }
  throw notFound("Action");
});

/**
 * POST /competitor-research/refresh {companyId, domain, parts[], provider?} — provider data (manager+); provider: dataforseo (default) | ahrefs | semrush (overview only)
 * POST /competitor-research/snapshot {companyId, domain, provider, …}    — numbers copied from Ahrefs/Semrush/Moz
 * POST /competitor-research/import-keywords?companyId=&domain=&tool=     — Semrush/Ahrefs organic keywords export
 * POST /competitor-research/scan {companyId, domain}                     — built-in website & content scan
 * POST /competitor-research/track {companyId, websiteId, keywords[]}     — gap keywords → Keywords module
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  switch (params.action) {
    case "refresh": {
      const b = await parseBody(req, z.object({ companyId: z.string().min(1), domain: z.string().min(3).max(300), parts: z.array(z.enum(RESEARCH_PARTS)).min(1).default(["overview"]), provider: z.enum(OVERVIEW_PROVIDERS).optional() }));
      await rateLimit(`cresearch:${user.id}`, 60, 60 * 60_000, b.parts.length);
      return refreshDomain(user, b.companyId, b.domain, b.parts, { provider: b.provider });
    }
    case "snapshot": {
      const b = await parseBody(
        req,
        z.object({
          companyId: z.string().min(1),
          domain: z.string().min(3).max(300),
          provider: z.string().trim().min(2).max(60),
          date: optDate,
          organicKeywords: optNum(0, 1e10),
          organicTraffic: optNum(0, 1e12),
          backlinks: optNum(0, 1e12),
          referringDomains: optNum(0, 1e10),
          domainRank: optNum(0, 1000),
          rankScale: optStr(60),
        }),
      );
      const int = (v: number | null | undefined) => (v == null ? v : Math.round(v));
      return addManualSnapshot(user, b.companyId, { ...b, organicKeywords: int(b.organicKeywords), backlinks: int(b.backlinks), referringDomains: int(b.referringDomains), domainRank: int(b.domainRank) });
    }
    case "import-keywords": {
      const sp = req.nextUrl.searchParams;
      const companyId = req1(sp.get("companyId"), "companyId");
      const domain = req1(sp.get("domain"), "domain");
      assertCompany(await getScope(user), companyId); // authorise before reading the upload
      await assertCompanyDomain(companyId, domain);
      const { rows, dryRun } = await readUploadRows(req);
      return importDomainKeywords(user, companyId, domain, sp.get("tool") ?? "Import", rows, dryRun);
    }
    case "scan": {
      const b = await parseBody(req, z.object({ companyId: z.string().min(1), domain: z.string().min(3).max(300) }));
      await rateLimit(`cscan:${user.id}`, 20, 60 * 60_000);
      return startSiteScan(user, b.companyId, b.domain);
    }
    case "track": {
      const b = await parseBody(req, z.object({ companyId: z.string().min(1), websiteId: optId, keywords: z.array(z.string().trim().min(1).max(300)).min(1).max(1000) }));
      return trackGapKeywords(user, b.companyId, b.websiteId ?? null, b.keywords);
    }
  }
  throw notFound("Action");
});
