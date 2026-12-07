import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertManages, getScope } from "@/lib/auth/scope";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { randomToken } from "@/lib/crypto";
import { parseNumberish } from "@/lib/seo/records";
import { linkedAccount } from "./connections";

/** Manual (non-API) data source for GA4 or Search Console, e.g. a site without API access. Data imported by CSV is labelled MANUAL. */
export async function createManualSource(user: SessionUser, kind: "ga4" | "gsc", input: { companyId: string; name: string; websiteId?: string | null }) {
  assertManages(await getScope(user), input.companyId);
  if (input.websiteId && !(await db.website.findFirst({ where: { id: input.websiteId, companyId: input.companyId } }))) throw badRequest("Website does not belong to this company");
  const row =
    kind === "ga4"
      ? await db.analyticsAccount.create({ data: { companyId: input.companyId, propertyId: `manual-${randomToken(6)}`, displayName: input.name, websiteId: input.websiteId ?? null, source: "MANUAL" } })
      : await db.searchConsoleAccount.create({ data: { companyId: input.companyId, siteUrl: input.name, websiteId: input.websiteId ?? null, source: "MANUAL" } });
  await audit({ userId: user.id, action: `${kind}.manual_create`, entityType: kind, entityId: row.id, companyId: input.companyId, summary: `Added manual ${kind === "ga4" ? "Analytics" : "Search Console"} source "${input.name}"` });
  return row;
}

const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const col = (row: Record<string, string>, ...names: string[]) => {
  const k = Object.keys(row).find((h) => names.some((x) => n(h) === n(x)));
  return k ? row[k]?.trim() ?? "" : "";
};
function date(v: string) {
  const m = v.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
  if (!m) throw new Error(`Date "${v}" must be YYYY-MM-DD`);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCDate() !== +m[3]) throw new Error(`Date "${v}" doesn't exist`);
  return d;
}
function num(v: string, label: string, opts: { pct?: boolean } = {}) {
  if (v === "") return null;
  const x = parseNumberish(v, opts.pct);
  if (typeof x !== "number" || Number.isNaN(x)) throw new Error(`${label} "${v}" is not a number`);
  return x;
}

/**
 * Authorisation for manual imports — call BEFORE reading/parsing the upload.
 * Only sources created as manual accept imports (a disconnected API source keeps its API history unmixed).
 */
export async function assertManualImport(user: SessionUser, kind: "ga4" | "gsc", id: string) {
  const acc = await linkedAccount(user, kind, id);
  assertManages(await getScope(user), acc.companyId);
  const row = kind === "ga4" ? await db.analyticsAccount.findUnique({ where: { id }, select: { source: true } }) : await db.searchConsoleAccount.findUnique({ where: { id }, select: { source: true } });
  if (row?.source !== "MANUAL") throw badRequest("Only manual sources accept CSV imports. This source holds Google API data — create a separate manual source instead.");
  return acc;
}

const BREAKDOWNS = ["channel", "page", "country", "device"] as const;

/** CSV/XLSX daily import for manual sources. Rows replace existing rows for the same date/breakdown. */
export async function importManual(user: SessionUser, kind: "ga4" | "gsc", id: string, rows: Record<string, string>[], dryRun: boolean) {
  const acc = await assertManualImport(user, kind, id);
  if (rows.length > 20000) throw badRequest("Import is limited to 20,000 rows");
  const errors: { row: number; message: string }[] = [];
  const ok: Record<string, unknown>[] = [];
  const seen = new Map<string, number>(); // natural key → first row number
  rows.forEach((r, i) => {
    const rowNum = Number(r.__row) || i + 2;
    try {
      const d = date(col(r, "date", "day"));
      let key: string;
      if (kind === "ga4") {
        // Dimension: explicit "Dimension" column, otherwise inferred from a Channel / Page / Country / Device column.
        let dimension = col(r, "dimension").toLowerCase();
        let value = col(r, "value", "dimension value");
        if (!dimension) {
          const present = BREAKDOWNS.filter((b) => col(r, b, b === "page" ? "landing page" : b) !== "");
          if (present.length > 1) throw new Error(`One breakdown per row — found ${present.join(" and ")}`);
          dimension = present[0] ?? "total";
          if (present[0]) value = col(r, present[0], present[0] === "page" ? "landing page" : present[0]);
        }
        if (!["total", ...BREAKDOWNS].includes(dimension as (typeof BREAKDOWNS)[number])) throw new Error(`Dimension must be total, channel, page, country or device`);
        if (dimension !== "total" && !value) throw new Error(`A ${dimension} row needs a value`);
        const users = num(col(r, "users", "total users"), "Users");
        const activeUsers = num(col(r, "active users"), "Active users");
        const engagementSec = num(col(r, "engagement time (s)", "engagement seconds", "user engagement duration"), "Engagement time");
        const div = activeUsers ?? users;
        key = `${d.getTime()}|${dimension}|${dimension === "total" ? "" : value}`;
        ok.push({ accountId: id, date: d, dimension, dimensionValue: dimension === "total" ? "" : value, users, activeUsers, newUsers: num(col(r, "new users"), "New users"), sessions: num(col(r, "sessions"), "Sessions"), engagedSessions: num(col(r, "engaged sessions"), "Engaged sessions"), engagementSec, avgEngagementSec: div && engagementSec != null ? engagementSec / div : null, conversions: num(col(r, "key events", "conversions", "leads"), "Key events"), source: "MANUAL" });
      } else {
        const dims = { query: col(r, "query", "top queries"), page: col(r, "page", "top pages"), country: col(r, "country"), device: col(r, "device") };
        const filled = Object.entries(dims).filter(([, v]) => v);
        if (filled.length > 1) throw new Error(`One breakdown per row — found ${filled.map(([k]) => k).join(" and ")}`);
        const clicks = num(col(r, "clicks"), "Clicks") ?? 0;
        const impressions = num(col(r, "impressions"), "Impressions") ?? 0;
        const ctrRaw = col(r, "ctr");
        const ctr = ctrRaw ? (num(ctrRaw, "CTR", { pct: true }) as number) : impressions ? clicks / impressions : 0;
        key = `${d.getTime()}|${dims.query}|${dims.page}|${dims.country}|${dims.device}`;
        ok.push({ accountId: id, date: d, ...dims, appearance: "", clicks: Math.round(clicks), impressions: Math.round(impressions), ctr: ctr > 1 ? ctr / 100 : ctr, position: num(col(r, "position", "avg position", "average position"), "Position") ?? 0, source: "MANUAL" });
      }
      if (seen.has(key)) {
        ok.pop();
        throw new Error(`Duplicate of row ${seen.get(key)} (same date and breakdown)`);
      }
      seen.set(key, rowNum);
    } catch (e) {
      if (errors.length < 200) errors.push({ row: rowNum, message: (e as Error).message });
    }
  });
  if (!dryRun && ok.length) {
    await db.$transaction(async (tx) => {
      for (const row of ok) {
        if (kind === "ga4") {
          const r = row as { accountId: string; date: Date; dimension: string; dimensionValue: string };
          await tx.analyticsMetric.deleteMany({ where: { accountId: r.accountId, date: r.date, dimension: r.dimension, dimensionValue: r.dimensionValue } });
          await tx.analyticsMetric.create({ data: row as never });
        } else {
          const r = row as { accountId: string; date: Date; query: string; page: string; country: string; device: string };
          await tx.searchPerformance.deleteMany({ where: { accountId: r.accountId, date: r.date, query: r.query, page: r.page, country: r.country, device: r.device, appearance: "" } });
          await tx.searchPerformance.create({ data: row as never });
        }
      }
    }, { timeout: 120_000 });
    if (kind === "ga4") await db.analyticsAccount.update({ where: { id }, data: { lastSyncedAt: new Date() } });
    else await db.searchConsoleAccount.update({ where: { id }, data: { lastSyncedAt: new Date() } });
    await audit({ userId: user.id, action: `${kind}.manual_import`, entityType: kind, entityId: id, companyId: acc.companyId, summary: `Imported ${ok.length} manual ${kind === "ga4" ? "Analytics" : "Search Console"} rows` });
  }
  return { total: rows.length, valid: ok.length, failed: rows.length - ok.length, errors, dryRun, companyId: acc.companyId };
}
