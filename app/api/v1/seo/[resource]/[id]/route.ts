import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { deleteRecord, getRecord, updateRecord } from "@/lib/seo/records";
import { resourceOr404 } from "@/lib/seo/api-helpers";
import { db } from "@/lib/db";

type P = { resource: string; id: string };

export const GET = withApi<P>(async (_req, { params }) => {
  const user = await requireUser();
  const def = resourceOr404(params.resource);
  const row = await getRecord(user, def, params.id);
  if (def.model === "seoPage") return { ...row, checklist: await db.seoChecklistItem.findMany({ where: { pageId: row.id }, orderBy: { sort: "asc" } }) };
  return row;
});

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  return updateRecord(user, resourceOr404(params.resource), params.id, await req.json().catch(() => ({})));
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  const user = await requireUser();
  await deleteRecord(user, resourceOr404(params.resource), params.id);
  return { ok: true };
});
