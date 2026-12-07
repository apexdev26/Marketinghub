import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { deleteReport, draftSummary, getReport } from "@/lib/reports/generate";
import { renderExport, type ExportFormat } from "@/lib/reports/export";
import { sendReport } from "@/lib/reports/deliver";
import { exportReportToSheets } from "@/lib/reports/sheets";
import { strList } from "@/lib/validation";

type P = { id: string };

/** GET /reports/:id · GET /reports/:id?export=pdf|xlsx|csv (file download) */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const r = await getReport(user, params.id);
  const f = req.nextUrl.searchParams.get("export");
  if (!f) return r;
  if (!["pdf", "xlsx", "csv"].includes(f)) throw badRequest("Unknown export format");
  await rateLimit(`rexport:${user.id}`, 120, 60 * 60_000);
  const file = await renderExport(r, f as ExportFormat);
  const body = typeof file.body === "string" ? file.body : new Uint8Array(file.body);
  return new Response(body, { headers: { "Content-Type": file.type, "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "private, no-store" } });
});

export const DELETE = withApi<P>(async (_req, { params }) => deleteReport(await requireUser(), params.id));

/**
 * POST /reports/:id?action=summary {provider?}   — draft an AI executive summary (needs approval before use)
 * POST /reports/:id?action=send {recipients, formats, waitForSummary?} — email now (managers)
 * POST /reports/:id?action=sheets — create a Google Sheet with the report (managers; company's Google Sheets connection)
 */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const action = req.nextUrl.searchParams.get("action");
  if (action === "summary") {
    const r = await getReport(user, params.id);
    const { provider } = await parseBody(req, z.object({ provider: z.string().max(20).nullable().optional() }));
    if (r.companyId) assertCompany(await getScope(user), r.companyId);
    await rateLimit(`aigen:${user.id}`, 60, 60 * 60_000);
    const g = await draftSummary(user, r.id, provider);
    return { id: g.id };
  }
  if (action === "sheets") {
    await rateLimit(`rsheets:${user.id}`, 30, 60 * 60_000);
    return exportReportToSheets(user, params.id);
  }
  if (action === "send") {
    const b = await parseBody(req, z.object({ recipients: strList, formats: strList, waitForSummary: z.boolean().optional() }));
    await rateLimit(`rsend:${user.id}`, 30, 60 * 60_000);
    return sendReport(user, params.id, b);
  }
  throw notFound("Action");
});
