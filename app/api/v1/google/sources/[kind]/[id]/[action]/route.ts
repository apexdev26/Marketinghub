import { z } from "zod";
import { withApi, parseBody, rateLimit, parseForm } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getScope, assertCompany } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { isGoogleSourceKind } from "@/lib/google/endpoints";
import { linkedAccount, syncNow } from "@/lib/google/connections";
import { assertManualImport, importManual } from "@/lib/google/manual";
import { addManualReview } from "@/lib/google/reviews";
import { ga4Report, gscReport } from "@/lib/google/reports";
import { gscInspect } from "@/lib/google/clients";
import { parseUpload } from "@/lib/export";
import { httpUrl, optDate, optStr } from "@/lib/validation";
import { audit } from "@/lib/services/audit";

type P = { kind: string; id: string; action: string };

/** GET /google/sources/ga4|gsc/:id/report?range=28d|…&from&to — aggregated report JSON (scoped). */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.action !== "report") throw notFound("Action");
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  if (params.kind === "ga4") return ga4Report(user, params.id, sp);
  if (params.kind === "gsc") return gscReport(user, params.id, sp);
  throw notFound("Report");
});

export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (!isGoogleSourceKind(params.kind)) throw notFound("Source type");
  const kind = params.kind;
  switch (params.action) {
    case "sync":
      await rateLimit(`gsync:${user.id}`, 30, 60 * 60_000);
      return syncNow(user, kind, params.id);
    case "import": {
      if (kind === "gbp") throw notFound("Action");
      // Authorise and size-check BEFORE reading or parsing the body.
      await assertManualImport(user, kind, params.id);
      if (Number(req.headers.get("content-length") ?? 0) > 11 * 1024 * 1024) throw badRequest("File is larger than 10 MB");
      const form = await parseForm(req);
      const file = form.get("file");
      if (!(file instanceof File) || !/\.(csv|xlsx)$/i.test(file.name)) throw badRequest("Choose a .csv or .xlsx file");
      if (file.size > 10 * 1024 * 1024) throw badRequest("File is larger than 10 MB");
      let rows: Record<string, string>[];
      try {
        rows = await parseUpload(file);
      } catch {
        throw badRequest("Could not read the file. Make sure it is a valid CSV or .xlsx with a header row.");
      }
      return importManual(user, kind, params.id, rows, form.get("dryRun") === "1");
    }
    case "inspect": {
      if (kind !== "gsc") throw notFound("Action");
      await rateLimit(`ginspect:${user.id}`, 100, 60 * 60_000); // Google allows ~2,000/day per property
      const acc = (await linkedAccount(user, "gsc", params.id)) as unknown as { companyId: string; integrationId: string | null; siteUrl: string };
      assertCompany(await getScope(user), acc.companyId);
      if (!acc.integrationId) throw badRequest("URL inspection needs a connected Search Console property");
      const { url } = await parseBody(req, z.object({ url: httpUrl(2000) }));
      const r = await gscInspect(acc.integrationId, acc.siteUrl, url);
      await audit({ userId: user.id, action: "gsc.inspect", entityType: "gsc", entityId: params.id, companyId: acc.companyId, summary: `URL inspection: ${url}` });
      return r.inspectionResult ?? {};
    }
    case "reviews": {
      if (kind !== "gbp") throw notFound("Action");
      const body = await parseBody(req, z.object({ reviewerName: optStr(120), rating: z.coerce.number().int().min(1).max(5), content: optStr(5000), reviewedAt: optDate, replyText: optStr(4000) }));
      return addManualReview(user, params.id, { ...body, reviewedAt: body.reviewedAt ?? new Date() });
    }
  }
  throw notFound("Action");
});
