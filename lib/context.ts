import "server-only";
import { cookies } from "next/headers";
import type { SessionUser } from "@/lib/auth/session";
import { canAccessCompany, getScope } from "@/lib/auth/scope";

export const COMPANY_COOKIE = "mh_company";

/** Company chosen in the top-bar selector, if the user can still access it. */
export async function getActiveCompanyId(user: SessionUser): Promise<string | undefined> {
  const id = (await cookies()).get(COMPANY_COOKIE)?.value;
  if (!id) return undefined;
  return canAccessCompany(await getScope(user), id) ? id : undefined;
}
