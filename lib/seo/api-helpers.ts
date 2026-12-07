import "server-only";
import type { NextRequest } from "next/server";
import { isResourceKey, RESOURCES, type ResourceDef } from "./defs";
import { notFound } from "@/lib/errors";
import type { ListFilters } from "./records";

export function resourceOr404(key: string): ResourceDef {
  if (!isResourceKey(key)) throw notFound("Module");
  return RESOURCES[key];
}

export function filtersFromQuery(def: ResourceDef, sp: URLSearchParams): ListFilters {
  const f: ListFilters = {};
  const g = (k: string) => sp.get(k)?.replace(/\u0000/g, "") || undefined;
  f.q = g("q")?.slice(0, 200);
  f.companyId = g("companyId") === "all" ? undefined : g("companyId");
  f.sort = g("sort");
  f.dir = g("dir") as "asc" | "desc" | undefined;
  f.view = g("view");
  f.refDomain = g("refDomain");
  for (const fd of def.fields) if (fd.filter && g(fd.key)) f[fd.key] = g(fd.key);
  return f;
}

export const isJson = (req: NextRequest) => (req.headers.get("content-type") ?? "").includes("application/json");
