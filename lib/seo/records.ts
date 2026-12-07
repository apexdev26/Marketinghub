import "server-only";
import { z, type ZodTypeAny } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope, type Scope } from "@/lib/auth/scope";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { httpUrl, optDate, optId, optNum, optStr, optUrl } from "@/lib/validation";
import { audit, diff } from "@/lib/services/audit";
import { todayKey } from "@/lib/utils";
import { PAGE_CHECKLIST, type FieldDef, type ResourceDef } from "./defs";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = {
  findMany(a: any): Promise<any[]>;
  findFirst(a: any): Promise<any>;
  count(a: any): Promise<number>;
  create(a: any): Promise<any>;
  update(a: any): Promise<any>;
  delete(a: any): Promise<any>;
  groupBy(a: any): Promise<any[]>;
};
export const delegate = (def: ResourceDef) => (db as any)[def.model] as Delegate;

// ───────────── validation built from field definitions ─────────────

const boolish = z.preprocess((v) => {
  if (typeof v === "boolean" || v === null || v === undefined) return v;
  const s = String(v).trim().toLowerCase();
  if (s === "") return null;
  if (["true", "yes", "y", "1", "on"].includes(s)) return true;
  if (["false", "no", "n", "0", "off"].includes(s)) return false;
  return v;
}, z.boolean().nullable().optional());

/**
 * Lenient number parsing for forms & imports:
 *  "1,200" / "1,200.50" → thousands separators; "2,50" → decimal comma; "$ 4.20" → currency stripped;
 *  "45%" → 45 (or 0.45 for 0–1 fields such as competition). Anything else → a clear error.
 */
export function parseNumberish(v: unknown, maxIsOne = false): unknown {
  if (typeof v !== "string") return v;
  let s = v.trim().replace(/[$€£₹\s]/g, "");
  if (s === "") return "";
  const pct = s.endsWith("%");
  if (pct) s = s.slice(0, -1);
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  const n = Number(s);
  return pct && maxIsOne ? n / 100 : n;
}

const numberish = (f: FieldDef) =>
  z.preprocess(
    (v) => {
      const n = parseNumberish(v, f.max === 1);
      return n === "" ? null : n;
    },
    z
      .number({ invalid_type_error: `${f.label} must be a number` })
      .min(f.min ?? -1e9, `${f.label} must be at least ${f.min}`)
      .max(f.max ?? 1e12, `${f.label} must be at most ${f.max}`)
      .nullable()
      .optional(),
  );

function fieldSchema(f: FieldDef): ZodTypeAny {
  const req = (s: ZodTypeAny) => (f.required ? s : s);
  switch (f.type) {
    case "text":
      return f.required ? z.string().trim().min(1, `${f.label} is required`).max(500) : optStr(500);
    case "textarea":
      return optStr(10000);
    case "email":
      return z.preprocess((v) => (v === "" ? null : v), z.string().trim().email().nullable().optional());
    case "url":
      return f.required ? httpUrl(2000) : optUrl;
    case "int":
      return numberish(f).refine((v) => v == null || Number.isInteger(v), `${f.label} must be a whole number`);
    case "number":
    case "money":
      return numberish(f);
    case "date":
      return optDate;
    case "bool":
      return boolish;
    case "select":
      return z.preprocess((v) => {
        if (v === "" || v == null) return v === "" ? null : v;
        // Accept labels case/punctuation-insensitively ("Do follow", "do-follow", "published") on import.
        const n = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
        return f.options!.find((o) => n(o) === n(String(v))) ?? v;
      }, f.required ? z.enum(f.options as [string, ...string[]]) : z.enum(f.options as [string, ...string[]]).nullable().optional());
    case "tags":
      return z.array(z.string()).optional();
    case "user":
    case "project":
    case "website":
    case "site":
      return f.required ? req(z.string().min(1, `${f.label} is required`)) : optId;
  }
}

export function recordSchema(def: ResourceDef, partial = false) {
  const shape: Record<string, ZodTypeAny> = {};
  for (const f of def.fields) if (!f.readOnly) shape[f.key] = partial ? fieldSchema(f).optional() : fieldSchema(f);
  // Pages derive their company from the website.
  if (def.scope === "company") shape.companyId = partial || def.model === "seoPage" ? z.string().optional() : z.string().min(1, "Select a company");
  return z.object(shape);
}

// ───────────── scoping ─────────────

/** Rows a user may see. Members: their companies, and records with no project / their projects / assigned to them. */
export function scopeWhere(def: ResourceDef, scope: Scope): Record<string, unknown> {
  if (def.scope === "global" || scope.all) return {};
  const base: Record<string, unknown> = { companyId: { in: scope.companyIds } };
  if (scope.projectIds && def.hasProject) {
    return { AND: [base, { OR: [{ projectId: null }, { projectId: { in: scope.projectIds } }, ...(def.hasAssignee ? [{ assigneeId: scope.userId }] : [])] }] };
  }
  return base;
}

export const includeFor = (def: ResourceDef) => ({
  ...(def.scope === "company" ? { company: { select: { id: true, name: true } } } : {}),
  ...(def.hasAssignee ? { assignee: { select: { id: true, fullName: true, avatarUrl: true } } } : {}),
  ...(def.hasProject ? { project: { select: { id: true, name: true } } } : {}),
  ...(def.hasWebsite ? { website: { select: { id: true, name: true, url: true } } } : {}),
  ...(def.model === "guestPost" ? { site: { select: { id: true, domain: true, authority: true, authorityMetric: true } } } : {}),
  ...(def.model === "seoPage" ? { checklist: { select: { done: true } } } : {}),
});

export type ListFilters = { q?: string; companyId?: string; sort?: string; dir?: "asc" | "desc"; skip?: number; take?: number } & Record<string, string | number | undefined>;

export function buildWhere(def: ResourceDef, scope: Scope, f: ListFilters) {
  const and: Record<string, unknown>[] = [scopeWhere(def, scope)];
  if (def.scope === "company" && f.companyId) and.push({ companyId: f.companyId });
  if (f.q) and.push({ OR: def.searchFields.map((k) => ({ [k]: { contains: String(f.q).replace(/\u0000/g, ""), mode: "insensitive" } })) });
  for (const fd of def.fields) {
    if (!fd.filter) continue;
    const v = f[fd.key];
    if (v === undefined || v === "") continue;
    if (fd.type === "select") {
      const vals = String(v).split(",").filter((x) => fd.options!.includes(x));
      if (vals.length) and.push({ [fd.key]: { in: vals } });
    } else if (v === "none") and.push({ [fd.key]: null });
    else and.push({ [fd.key]: String(v) });
  }
  // Module-specific quick filters
  if (f.view === "mine" && def.hasAssignee) and.push({ assigneeId: scope.userId });
  if (f.view === "unverified" && def.model === "backlink") and.push({ status: "PUBLISHED" });
  if (f.view === "lost" && def.model === "backlink") and.push({ status: "LOST" });
  if (f.view === "ranking" && def.model === "keyword") and.push({ currentPosition: { not: null } });
  if (f.view === "top10" && def.model === "keyword") and.push({ currentPosition: { lte: 10 } });
  if (f.refDomain && def.model === "backlink") and.push({ refDomain: String(f.refDomain) });
  return { AND: and };
}

function orderBy(def: ResourceDef, f: ListFilters) {
  const field = f.sort && (def.fields.some((x) => x.key === f.sort) || ["createdAt", "updatedAt"].includes(f.sort)) ? f.sort : def.defaultSort.field;
  const dir = f.dir === "asc" || f.dir === "desc" ? f.dir : def.defaultSort.dir;
  // `nulls: last` is only valid on optional columns.
  const NON_NULL = new Set(["createdAt", "updatedAt", "status", "linkType", "priority", "location", "language", "isActive", "refDomain", "url", "metricsSource"]);
  const nullable = !NON_NULL.has(field) && !def.fields.find((x) => x.key === field)?.required;
  return [nullable ? { [field]: { sort: dir, nulls: "last" } } : { [field]: dir }, { id: "asc" }];
}

export async function listRecords(user: SessionUser, def: ResourceDef, f: ListFilters) {
  const scope = await getScope(user);
  if (f.companyId && def.scope === "company") assertCompany(scope, f.companyId);
  const where = buildWhere(def, scope, f);
  const m = delegate(def);
  const [items, total] = await Promise.all([m.findMany({ where, include: includeFor(def), orderBy: orderBy(def, f), skip: f.skip, take: f.take }), m.count({ where })]);
  return { items, total };
}

export async function statusCounts(user: SessionUser, def: ResourceDef, f: ListFilters) {
  if (!def.statusField) return {};
  const scope = await getScope(user);
  const where = buildWhere(def, scope, { ...f, [def.statusField]: undefined });
  const rows = await delegate(def).groupBy({ by: [def.statusField], where, _count: true });
  return Object.fromEntries(rows.map((r) => [r[def.statusField!], r._count])) as Record<string, number>;
}

export async function getRecord(user: SessionUser, def: ResourceDef, id: string) {
  const scope = await getScope(user);
  const row = await delegate(def).findFirst({ where: { AND: [{ id }, scopeWhere(def, scope)] }, include: includeFor(def) });
  if (!row) throw notFound(def.singular[0].toUpperCase() + def.singular.slice(1));
  return row;
}

// ───────────── reference validation & derived fields ─────────────

export function domainOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return url.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0].toLowerCase();
  }
}

async function validateRefs(def: ResourceDef, companyId: string | null, data: Record<string, any>, scope: Scope) {
  if (data.websiteId) {
    const w = await db.website.findFirst({ where: { id: data.websiteId, ...(companyId ? { companyId } : {}) } });
    if (!w) throw badRequest("Website does not belong to this company");
  }
  if (data.projectId) {
    const p = await db.project.findFirst({ where: { id: data.projectId, companyId: companyId ?? undefined, archivedAt: null } });
    if (!p) throw badRequest("Project does not belong to this company");
    if (scope.projectIds && !scope.projectIds.includes(p.id)) throw forbidden("You are not assigned to that project");
  }
  if (data.assigneeId) {
    const u = await db.user.findFirst({
      where: { id: data.assigneeId, isActive: true, OR: [{ role: "SUPER_ADMIN" }, ...(companyId ? [{ companyMemberships: { some: { companyId } } }] : [])] },
    });
    if (!u) throw badRequest("Assignee must be an active member of the company");
  }
  if (data.siteId) {
    if (!(await db.guestPostSite.findUnique({ where: { id: data.siteId } }))) throw badRequest("Publisher site not found");
  }
}

function derive(def: ResourceDef, data: Record<string, any>, before?: Record<string, any>) {
  // Non-nullable columns with defaults: an empty form value means "use the default", never null.
  for (const k of ["status", "linkType", "priority", "isActive"]) if (data[k] === null) delete data[k];
  if (def.model === "keyword") {
    if (data.location === null) data.location = "";
    if (data.language === null) data.language = "en";
  }
  if (def.model === "backlink" && data.sourceUrl) data.refDomain = domainOf(data.sourceUrl);
  if (def.model === "guestPostSite" && data.domain) data.domain = domainOf(data.domain.includes("://") ? data.domain : `https://${data.domain}`);
  const status = data.status;
  if (status && status !== before?.status) {
    const today = todayKey();
    if (["backlink", "guestPost"].includes(def.model)) {
      if (status === "CONTENT_SUBMITTED" && !before?.submittedAt && !data.submittedAt) data.submittedAt = today;
      if (status === "PUBLISHED" && !before?.publishedAt && !data.publishedAt) data.publishedAt = today;
      // Lost date: set when someone marks it lost by hand, cleared when it is live again.
      if (status === "LOST" && !data.lostAt) data.lostAt = new Date();
      if (before?.status === "LOST" && status !== "LOST") data.lostAt = null;
      if (status === "OUTREACH_SENT" && def.model === "guestPost" && !before?.outreachAt && !data.outreachAt) data.outreachAt = today;
    }
    if (def.model === "citation") {
      if (status === "SUBMITTED" && !before?.submittedAt && !data.submittedAt) data.submittedAt = today;
      if (status === "LIVE" && !before?.liveAt && !data.liveAt) data.liveAt = today;
    }
    // Completion date is a calendar day (same convention as all date fields).
    if (def.model === "seoPage") data.completedAt = status === "COMPLETED" ? (data.completedAt ?? today) : null;
  }
  return data;
}

/** Keyword → page mapping: link to the inventory page whose URL matches the mapped URL. */
async function linkKeywordPage(def: ResourceDef, companyId: string | null, data: Record<string, any>) {
  if (def.model !== "keyword" || !("targetUrl" in data) || !companyId) return;
  if (!data.targetUrl) {
    data.pageId = null;
    return;
  }
  const strip = (u: string) => u.replace(/\/+$/, "");
  const page = await db.seoPage.findFirst({ where: { companyId, url: { in: [data.targetUrl, strip(data.targetUrl), `${strip(data.targetUrl)}/`] } }, select: { id: true } });
  data.pageId = page?.id ?? null;
}

// ───────────── permissions ─────────────

export function assertCanEdit(scope: Scope, def: ResourceDef, row: any, data?: Record<string, any>) {
  if (scope.role !== "MEMBER") return;
  // Members work on records assigned to them or unassigned ones, and may only (re)assign to themselves.
  if (def.hasAssignee && row && row.assigneeId && row.assigneeId !== scope.userId) throw forbidden(`This ${def.singular} is assigned to someone else`);
  if (def.hasAssignee && data?.assigneeId && data.assigneeId !== scope.userId) throw forbidden("Team members can only assign work to themselves");
}

// ───────────── create / update / delete ─────────────

export async function createRecord(user: SessionUser, def: ResourceDef, raw: unknown) {
  const scope = await getScope(user);
  const data: Record<string, any> = recordSchema(def).parse(raw);
  let companyId: string | null = null;
  if (def.model === "seoPage") {
    const w = await db.website.findUnique({ where: { id: data.websiteId }, select: { companyId: true } });
    if (!w) throw badRequest("Website not found");
    data.companyId = w.companyId;
  }
  if (def.scope === "company") {
    companyId = data.companyId;
    assertCompany(scope, companyId!);
  }
  assertCanEdit(scope, def, null, data);
  if (scope.projectIds && def.hasProject && data.projectId == null && def.hasAssignee) data.assigneeId ??= user.id;
  await validateRefs(def, companyId, data, scope);
  derive(def, data);
  await linkKeywordPage(def, companyId, data);
  if (def.model === "seoPage") data.checklist = { create: PAGE_CHECKLIST.map((c, i) => ({ key: c.key, label: c.label, sort: i })) };
  if (def.model === "keyword" && !data.location && companyId) {
    data.location = (await db.company.findUnique({ where: { id: companyId }, select: { targetCountry: true } }))?.targetCountry ?? "";
  }
  try {
    const row = await delegate(def).create({ data, include: includeFor(def) });
    await audit({ userId: user.id, action: `${def.model}.create`, entityType: def.model, entityId: row.id, companyId, projectId: data.projectId ?? null, summary: `Added ${def.singular} ${labelOf(def, row)}`, after: raw });
    return row;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw badRequest(`This ${def.singular} already exists`);
    throw e;
  }
}

export async function updateRecord(user: SessionUser, def: ResourceDef, id: string, raw: unknown) {
  const scope = await getScope(user);
  const before = await getRecord(user, def, id);
  const data: Record<string, any> = recordSchema(def, true).parse(raw);
  delete data.companyId; // records never move between companies
  if (def.model === "seoPage" && data.websiteId && data.websiteId !== before.websiteId) throw badRequest("Pages cannot be moved to another website");
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  assertCanEdit(scope, def, before, data);
  const companyId = def.scope === "company" ? before.companyId : null;
  const changedRefs = Object.fromEntries(["websiteId", "projectId", "assigneeId", "siteId"].filter((k) => k in data && data[k] !== before[k]).map((k) => [k, data[k]]));
  await validateRefs(def, companyId, changedRefs, scope);
  derive(def, data, before);
  await linkKeywordPage(def, companyId, data);
  const row = await delegate(def).update({ where: { id }, data, include: includeFor(def) });
  const d = diff(before, data);
  if (d.changed) await audit({ userId: user.id, action: `${def.model}.update`, entityType: def.model, entityId: id, companyId, projectId: row.projectId ?? null, summary: `Updated ${def.singular} ${labelOf(def, row)}`, before: d.before, after: d.after });
  return row;
}

export async function deleteRecord(user: SessionUser, def: ResourceDef, id: string) {
  const scope = await getScope(user);
  if (scope.role === "MEMBER") throw forbidden("Only managers can delete records");
  const row = await getRecord(user, def, id);
  // Integrity check uses the global count internally; it is never returned to the client.
  if (def.model === "guestPostSite" && (await db.guestPost.count({ where: { siteId: id } })) > 0) throw badRequest("This site has guest posts. Mark it inactive instead of deleting it.");
  await delegate(def).delete({ where: { id } });
  await audit({ userId: user.id, action: `${def.model}.delete`, entityType: def.model, entityId: id, companyId: row.companyId ?? null, summary: `Deleted ${def.singular} ${labelOf(def, row)}`, before: row });
}

export function labelOf(def: ResourceDef, row: any): string {
  const k = def.fields[0].key;
  if (def.model === "guestPost") return row.title ?? row.site?.domain ?? row.id;
  return String(row[k] ?? row.id).slice(0, 120);
}

// ───────────── import ─────────────

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function mapHeaders(def: ResourceDef, headers: string[]) {
  const map: Record<string, string> = {};
  for (const h of headers) {
    if (h.startsWith("__")) continue;
    // "Assigned to (email)" → "assignedto": ignore hints in brackets.
    const n = norm(h.replace(/\(.*?\)|\[.*?\]/g, ""));
    if (!n) continue;
    const f = def.fields.find((fd) => !fd.readOnly && ((!fd.aliasesOnly && (norm(fd.key) === n || norm(fd.label.replace(/\(.*?\)/g, "")) === n)) || fd.aliases?.some((a) => norm(a) === n)));
    if (f && !Object.values(map).includes(f.key)) map[h] = f.key;
  }
  return map;
}

export type ImportResult = { total: number; created: number; updated: number; failed: number; errors: { row: number; message: string }[]; mapped: Record<string, string>; unmapped: string[]; dryRun: boolean };

export async function importRecords(
  user: SessionUser,
  def: ResourceDef,
  rows: Record<string, string>[],
  opts: { companyId?: string; websiteId?: string; projectId?: string; dryRun: boolean },
): Promise<ImportResult> {
  const scope = await getScope(user);
  if (def.scope === "company") {
    if (!opts.companyId) throw badRequest("Select the company to import into");
    assertCompany(scope, opts.companyId);
  }
  if (rows.length > 5000) throw badRequest("Import is limited to 5,000 rows per file");
  const headers = rows.length ? Object.keys(rows[0]).filter((h) => !h.startsWith("__")) : [];
  const mapped = mapHeaders(def, headers);
  const unmapped = headers.filter((h) => !mapped[h]);
  const requiredMissing = def.fields.filter((f) => f.required && !f.readOnly && !Object.values(mapped).includes(f.key) && !(f.key === "websiteId" && opts.websiteId));
  if (requiredMissing.length) throw badRequest(`Missing required column(s): ${requiredMissing.map((f) => f.label).join(", ")}`);

  // Lookup tables for reference columns (accept names/emails/URLs instead of ids)
  const companyId = opts.companyId ?? null;
  const [members, projects, websites] = await Promise.all([
    companyId ? db.user.findMany({ where: { isActive: true, OR: [{ companyMemberships: { some: { companyId } } }, { role: "SUPER_ADMIN" }] }, select: { id: true, email: true, fullName: true } }) : [],
    // Members may only reference projects they're assigned to.
    companyId ? db.project.findMany({ where: { companyId, archivedAt: null, ...(scope.projectIds ? { id: { in: scope.projectIds } } : {}) }, select: { id: true, name: true } }) : [],
    companyId ? db.website.findMany({ where: { companyId }, select: { id: true, name: true, url: true } }) : [],
  ]);
  const findUser = (v: string) => members.find((u) => u.id === v || u.email.toLowerCase() === v.toLowerCase() || u.fullName.toLowerCase() === v.toLowerCase())?.id;
  const findProject = (v: string) => projects.find((p) => p.id === v || p.name.toLowerCase() === v.toLowerCase())?.id;
  const findWebsite = (v: string) => websites.find((w) => w.id === v || w.name.toLowerCase() === v.toLowerCase() || domainOf(w.url) === domainOf(v.includes("://") ? v : `https://${v}`))?.id;
  // Default website/project from the form must belong to the target company (and, for members, their projects).
  if (opts.websiteId && !websites.some((w) => w.id === opts.websiteId)) throw badRequest("The default website doesn't belong to this company");
  if (opts.projectId && !projects.some((p) => p.id === opts.projectId)) throw badRequest("The default project doesn't belong to this company or you're not assigned to it");

  const result: ImportResult = { total: rows.length, created: 0, updated: 0, failed: 0, errors: [], mapped, unmapped, dryRun: opts.dryRun };
  const m = delegate(def);
  const schema = recordSchema(def);
  const companyCountry = def.model === "keyword" && companyId ? ((await db.company.findUnique({ where: { id: companyId }, select: { targetCountry: true } }))?.targetCountry ?? "") : "";
  const seenKeys = new Set<string>(); // same natural key twice in one file → 2nd is an update (preview matches the real run)

  for (let i = 0; i < rows.length; i++) {
    const rowNum = Number(rows[i].__row) || i + 2; // real spreadsheet line (header is row 1)
    try {
      const raw: Record<string, any> = {};
      for (const [h, key] of Object.entries(mapped)) raw[key] = rows[i][h]?.toString().trim() ?? "";
      if (Object.values(raw).every((v) => v === "")) continue;
      if (def.scope === "company") raw.companyId = companyId;
      if (def.model === "keyword" && !raw.location) raw.location = companyCountry; // same default as the form
      // resolve references
      for (const f of def.fields) {
        const v = raw[f.key];
        if (!v) {
          if (f.type === "website" && opts.websiteId) raw[f.key] = opts.websiteId;
          if (f.type === "project" && opts.projectId) raw[f.key] = opts.projectId;
          continue;
        }
        if (f.type === "user") raw[f.key] = findUser(v) ?? fail(`Unknown user "${v}" (use email or full name of a company member)`);
        if (f.type === "project") raw[f.key] = findProject(v) ?? fail(`Unknown project "${v}"`);
        if (f.type === "website") raw[f.key] = findWebsite(v) ?? fail(`Unknown website "${v}"`);
        if (f.type === "site") {
          const domain = domainOf(v.includes("://") ? v : `https://${v}`);
          let site = await db.guestPostSite.findUnique({ where: { domain } });
          if (!site && !opts.dryRun) site = await db.guestPostSite.create({ data: { domain } });
          raw[f.key] = site?.id ?? `new:${domain}`;
        }
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        const flat = parsed.error.flatten().fieldErrors;
        fail(Object.entries(flat).map(([k, v]) => `${def.fields.find((f) => f.key === k)?.label ?? k}: ${(v as string[]).join(", ")}`).join("; "));
      }
      const data: Record<string, any> = parsed.data!;
      if (scope.role === "MEMBER" && data.assigneeId && data.assigneeId !== user.id) fail("Team members can only assign rows to themselves");
      if (def.model === "seoPage") {
        if (!data.websiteId) fail("Website is required");
        data.companyId = companyId;
      }
      // Upsert on the natural key
      let existing: any = null;
      let keyStr: string | null = null;
      if (def.uniqueKey) {
        const key: Record<string, any> = def.scope === "company" ? { companyId } : {};
        for (const k of def.uniqueKey) key[k] = k === "domain" ? domainOf(data[k].includes("://") ? data[k] : `https://${data[k]}`) : (data[k] ?? (k === "location" ? "" : null));
        // Only upsert when the identifying values are present (e.g. a guest post without a title is always new).
        const identifying = def.uniqueKey.filter((k) => !["websiteId", "location"].includes(k));
        if (identifying.every((k) => key[k] != null && key[k] !== "")) {
          keyStr = JSON.stringify(key).toLowerCase();
          existing = await m.findFirst({ where: { AND: [key, scopeWhere(def, scope)] } });
        }
      }
      if (opts.dryRun) {
        existing || (keyStr && seenKeys.has(keyStr)) ? result.updated++ : result.created++;
        if (keyStr) seenKeys.add(keyStr);
        continue;
      }
      await linkKeywordPage(def, companyId, data);
      if (existing) {
        const patch = Object.fromEntries(Object.entries(data).filter(([k, v]) => v !== null && v !== undefined && k !== "companyId" && Object.values(mapped).includes(k)));
        assertCanEdit(scope, def, existing, patch);
        derive(def, patch, existing);
        await m.update({ where: { id: existing.id }, data: patch });
        result.updated++;
      } else {
        derive(def, data);
        if (def.model === "seoPage") data.checklist = { create: PAGE_CHECKLIST.map((c, j) => ({ key: c.key, label: c.label, sort: j })) };
        await m.create({ data });
        result.created++;
      }
    } catch (e) {
      result.failed++;
      if (result.errors.length < 200) result.errors.push({ row: rowNum, message: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!opts.dryRun && (result.created || result.updated)) {
    await audit({ userId: user.id, action: `${def.model}.import`, entityType: def.model, companyId, summary: `Imported ${def.title.toLowerCase()}: ${result.created} created, ${result.updated} updated, ${result.failed} failed` });
  }
  return result;
}

function fail(message: string): never {
  throw new Error(message);
}

// ───────────── export ─────────────

export function exportColumns(def: ResourceDef) {
  const cols: { header: string; value: (r: any) => any }[] = [];
  if (def.scope === "company") cols.push({ header: "Company", value: (r) => r.company?.name });
  for (const f of def.fields) {
    const v = (r: any) => {
      switch (f.type) {
        case "user":
          return r.assignee?.email ? r.assignee.email : r.assignee?.fullName;
        case "project":
          return r.project?.name;
        case "website":
          return r.website?.url;
        case "site":
          return r.site?.domain;
        case "bool":
          return r[f.key] == null ? "" : r[f.key] ? "Yes" : "No";
        case "money":
          return r[f.key] == null ? "" : Number(r[f.key]);
        default:
          return r[f.key];
      }
    };
    cols.push({ header: f.aliasesOnly ? f.aliases![0] : f.label, value: v }); // headers re-import cleanly
  }
  if (def.model === "keyword") cols.push({ header: "Data source", value: (r) => r.source }, { header: "Metrics provider", value: (r) => r.metricsProvider }, { header: "Ranked URL", value: (r) => r.rankedUrl }, { header: "Rank checked", value: (r) => r.rankCheckedAt });
  if (def.model === "backlink") cols.push({ header: "Referring domain", value: (r) => r.refDomain }, { header: "Last check", value: (r) => r.lastCheckedAt }, { header: "Check result", value: (r) => r.checkResult });
  if (def.model === "guestPostSite") cols.push({ header: "Metrics source", value: (r) => r.metricsSource });
  return cols;
}
