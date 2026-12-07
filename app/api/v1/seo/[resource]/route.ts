import { withApi, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { createRecord, exportColumns, listRecords, statusCounts } from "@/lib/seo/records";
import { filtersFromQuery, resourceOr404 } from "@/lib/seo/api-helpers";
import { exportRows } from "@/lib/export";

type P = { resource: string };

export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const def = resourceOr404(params.resource);
  const sp = req.nextUrl.searchParams;
  const f = filtersFromQuery(def, sp);
  const format = sp.get("format");
  if (format === "csv" || format === "xlsx") {
    const { items } = await listRecords(user, def, { ...f, take: 20000 });
    return exportRows(items, exportColumns(def), format, `${def.key}-${new Date().toISOString().slice(0, 10)}`);
  }
  const { page, pageSize, skip, take } = pageParams(sp, 25);
  const [{ items, total }, counts] = await Promise.all([listRecords(user, def, { ...f, skip, take }), statusCounts(user, def, f)]);
  return { items, total, page, pageSize, statusCounts: counts };
});

export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const def = resourceOr404(params.resource);
  return createRecord(user, def, await req.json().catch(() => ({})));
});
