import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { canAccessCompany, companyWhere, getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { dataForSeoReady } from "@/lib/integrations/dataforseo";
import { adLibraryToken } from "./ads";
import { overviewReady } from "./seo-apis";

/** Company for a competitor page: ?companyId (if allowed) → the top-bar company → the first company in scope. */
export async function pickCompany(user: SessionUser, requested?: string) {
  const scope = await getScope(user);
  const companies = await db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } });
  const active = await getActiveCompanyId(user);
  const companyId = (requested && canAccessCompany(scope, requested) ? requested : undefined) ?? active ?? companies[0]?.id;
  return { companies, companyId, scope, manager: scope.role !== "MEMBER" };
}

/** Which research sources are configured (drives the "how to get data" hints; never exposes credentials). */
export async function sourcesReady() {
  const [dfs, adlib, direct] = await Promise.all([dataForSeoReady(), adLibraryToken(), overviewReady()]);
  return { dataForSeo: dfs, adLibrary: !!adlib, ahrefs: direct.ahrefs, semrush: direct.semrush };
}
