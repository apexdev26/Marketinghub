import { withApi, parseForm } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { importRecords } from "@/lib/seo/records";
import { resourceOr404 } from "@/lib/seo/api-helpers";
import { parseUpload } from "@/lib/export";
import { badRequest } from "@/lib/errors";

type P = { resource: string };

/** CSV template with the accepted column headers. */
export const GET = withApi<P>(async (_req, { params }) => {
  await requireUser();
  const def = resourceOr404(params.resource);
  const headers = def.fields.filter((f) => !f.readOnly).map((f) => (f.aliasesOnly ? f.aliases![0] : f.type === "user" ? `${f.label} (email)` : f.label));
  const csv = "﻿" + headers.map((h) => `"${h}"`).join(",") + "\n";
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${def.key}-import-template.csv"` } });
});

/** multipart: file (.csv/.xlsx), companyId, websiteId?, projectId?, dryRun=1 for preview */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const def = resourceOr404(params.resource);
  const form = await parseForm(req);
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a CSV or Excel (.xlsx) file");
  if (file.size > 10 * 1024 * 1024) throw badRequest("File is larger than 10 MB");
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw badRequest("Only .csv and .xlsx files are supported");
  let rows: Record<string, string>[];
  try {
    rows = await parseUpload(file);
  } catch {
    throw badRequest("Could not read the file. Make sure it is a valid CSV or .xlsx with a header row.");
  }
  if (!rows.length) throw badRequest("The file has no data rows");
  const s = (k: string) => (typeof form.get(k) === "string" && form.get(k) ? String(form.get(k)) : undefined);
  return importRecords(user, def, rows, { companyId: s("companyId"), websiteId: s("websiteId"), projectId: s("projectId"), dryRun: form.get("dryRun") === "1" });
});
