import { withApi, parseBody, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { companySchema } from "@/lib/validation";
import { createCompany, listCompanies } from "@/lib/services/companies";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const { page, pageSize, skip, take } = pageParams(sp);
  const { items, total } = await listCompanies(user, { q: sp.get("q") ?? undefined, skip, take });
  return { items, total, page, pageSize };
});

export const POST = withApi(async (req) => {
  const user = await requireUser("company.create");
  return createCompany(user, await parseBody(req, companySchema));
});
