import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { todayKey } from "@/lib/utils";
import { singleFlight } from "@/lib/single-flight";
import { ahrefsOverview, semrushOverview, type OverviewProvider } from "./seo-apis";
import { col, dateCell, hasCol, numCell, type ImportResult } from "@/lib/manual-import";
import { assertCompanyDomain, ownDomains } from "./competitors";
import { backlinkSummary, domainOverview, PROVIDER, rankedKeywords, topPages } from "./provider";

export const RESEARCH_PARTS = ["overview", "keywords", "pages"] as const;
export type ResearchPart = (typeof RESEARCH_PARTS)[number];

/** Location used for organic research: the company's target country (provider location name), else the provider default. */
export async function researchLocation(companyId: string) {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { targetCountry: true } });
  return c?.targetCountry?.trim() ?? "";
}

/**
 * Pull provider data for one domain (one of the company's sites or competitors). Paid calls → managers only.
 * Overview + backlink summary → a dated DomainSnapshot; keywords/pages replace the domain's previous set.
 */
export async function refreshDomain(user: SessionUser, companyId: string, domain: string, parts: ResearchPart[] = ["overview"], opts: { keywordLimit?: number; provider?: OverviewProvider } = {}) {
  assertManages(await getScope(user), companyId);
  if (opts.provider && opts.provider !== "dataforseo" && parts.some((p) => p !== "overview")) throw badRequest("Ahrefs and Semrush provide domain metrics here; keyword and page lists come from DataForSEO or an export import");
  return singleFlight(`refresh:${companyId}:${domain}:${[...parts].sort().join(",")}:${opts.provider ?? "dataforseo"}`, () => doRefresh(user, companyId, domain, parts, opts));
}

async function doRefresh(user: SessionUser, companyId: string, domain: string, parts: ResearchPart[], opts: { keywordLimit?: number; provider?: OverviewProvider }) {
  const target = await assertCompanyDomain(companyId, domain);
  const location = await researchLocation(companyId);
  const out: Record<string, unknown> = {};
  const notes: string[] = [];
  if (parts.includes("overview") && (opts.provider === "ahrefs" || opts.provider === "semrush")) {
    const m = opts.provider === "ahrefs" ? await ahrefsOverview(domain, location) : await semrushOverview(domain, location);
    notes.push(...m.notes);
    const date = todayKey();
    const data = { source: "API" as const, organicKeywords: m.organicKeywords, organicTop3: m.organicTop3, organicTraffic: m.organicTraffic, organicTrafficValue: m.organicTrafficValue, backlinks: m.backlinks, referringDomains: m.referringDomains, domainRank: m.domainRank, rankScale: m.domainRank != null ? m.rankScale : null, createdById: user.id };
    const update = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
    await db.domainSnapshot.upsert({ where: { companyId_domain_date_provider: { companyId, domain, date, provider: m.provider } }, create: { companyId, domain, date, provider: m.provider, ...data }, update });
    out.overview = { ...data, provider: m.provider };
  } else if (parts.includes("overview")) {
    const ov = await domainOverview(domain, location);
    let bl: Awaited<ReturnType<typeof backlinkSummary>> | null = null;
    try {
      bl = await backlinkSummary(domain, "domain");
    } catch (e) {
      // The Backlinks API is a separate DataForSEO subscription — organic data is still stored without it.
      notes.push(`Backlink totals unavailable: ${(e as Error).message}`);
    }
    const date = todayKey();
    const data = {
      source: "API" as const,
      organicKeywords: ov?.organicKeywords ?? null,
      organicTop3: ov?.top3 ?? null,
      organicTop10: ov?.top10 ?? null,
      organicTraffic: ov?.etv ?? null,
      organicTrafficValue: ov?.etvCost ?? null,
      backlinks: bl?.backlinks ?? null,
      referringDomains: bl?.referringDomains ?? null,
      nofollowBacklinks: bl?.nofollowBacklinks ?? null,
      domainRank: bl?.rank ?? null,
      rankScale: bl?.rank != null ? "DataForSEO rank (0–1000)" : null,
      spamScore: bl?.spamScore ?? null,
      createdById: user.id,
    };
    // A second refresh the same day (e.g. Backlinks API down this time) must not wipe numbers stored earlier with nulls.
    const update = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
    await db.domainSnapshot.upsert({ where: { companyId_domain_date_provider: { companyId, domain, date, provider: PROVIDER } }, create: { companyId, domain, date, provider: PROVIDER, ...data }, update });
    out.overview = { ...data, found: !!ov };
  }
  if (parts.includes("keywords")) {
    const rows = await rankedKeywords(domain, location, Math.min(opts.keywordLimit ?? 1000, 1000));
    await db.$transaction([
      db.domainKeyword.deleteMany({ where: { companyId, domain, location } }),
      db.domainKeyword.createMany({ data: rows.map((r) => ({ companyId, domain, location, keyword: r.keyword.slice(0, 300), position: r.position, url: r.url ?? null, searchVolume: r.searchVolume ?? null, cpc: r.cpc ?? null, difficulty: r.difficulty ?? null, etv: r.etv ?? null, intent: r.intent ?? null, provider: PROVIDER, source: "API" as const })), skipDuplicates: true }),
    ]);
    out.keywords = rows.length;
  }
  if (parts.includes("pages")) {
    const pages = await topPages(domain, location, 100);
    await db.$transaction([
      db.domainPage.deleteMany({ where: { companyId, domain, location } }),
      db.domainPage.createMany({ data: pages.map((p) => ({ companyId, domain, location, url: p.url.slice(0, 2000), etv: p.etv, keywords: p.keywords, top3: p.top3, top10: p.top10, provider: PROVIDER, source: "API" as const })), skipDuplicates: true }),
    ]);
    out.pages = pages.length;
  }
  if (target.kind === "competitor") await db.competitor.update({ where: { id: target.competitor.id }, data: { metricsAt: new Date() } });
  await audit({ userId: user.id, action: "competitor.research", entityType: target.kind === "competitor" ? "Competitor" : "Website", entityId: target.kind === "competitor" ? target.competitor.id : undefined, companyId, summary: `Refreshed ${parts.join(", ")} for ${domain} from ${opts.provider === "ahrefs" ? "Ahrefs" : opts.provider === "semrush" ? "Semrush" : PROVIDER}` });
  return { ...out, notes };
}

export type ManualSnapshotInput = {
  domain: string;
  provider: string; // e.g. "Ahrefs", "Semrush", "Moz"
  date?: Date | null;
  organicKeywords?: number | null;
  organicTraffic?: number | null;
  backlinks?: number | null;
  referringDomains?: number | null;
  domainRank?: number | null;
  rankScale?: string | null;
};

/** Numbers copied from another tool (Ahrefs, Semrush, Moz…) — labelled "<tool> (manual)" and MANUAL. */
export async function addManualSnapshot(user: SessionUser, companyId: string, input: ManualSnapshotInput) {
  assertCompany(await getScope(user), companyId);
  await assertCompanyDomain(companyId, input.domain);
  const date = input.date ?? todayKey();
  if (date > todayKey()) throw badRequest("The date can't be in the future");
  const provider = `${input.provider.trim().slice(0, 60)} (manual)`;
  const data = { source: "MANUAL" as const, organicKeywords: input.organicKeywords ?? null, organicTraffic: input.organicTraffic ?? null, backlinks: input.backlinks ?? null, referringDomains: input.referringDomains ?? null, domainRank: input.domainRank ?? null, rankScale: input.rankScale ?? (input.domainRank != null ? input.provider : null), createdById: user.id };
  await db.domainSnapshot.upsert({ where: { companyId_domain_date_provider: { companyId, domain: input.domain, date, provider } }, create: { companyId, domain: input.domain, date, provider, ...data }, update: data });
  await audit({ userId: user.id, action: "competitor.manual_metrics", entityType: "DomainSnapshot", companyId, summary: `Recorded ${provider} metrics for ${input.domain}` });
  return { ok: true };
}

/**
 * Organic keyword export from Semrush / Ahrefs / similar → DomainKeyword rows (MANUAL, labelled with the tool).
 * Required: Keyword, Position. Optional: Search Volume/Volume, URL, Traffic, CPC, Keyword Difficulty/KD.
 */
export async function importDomainKeywords(user: SessionUser, companyId: string, domain: string, tool: string, rows: Record<string, string>[], dryRun: boolean): Promise<ImportResult> {
  assertCompany(await getScope(user), companyId);
  await assertCompanyDomain(companyId, domain);
  if (rows.length > 20000) throw badRequest("Import is limited to 20,000 rows");
  const missing = [["Keyword"], ["Position", "Current position", "Pos."]].filter((n) => !hasCol(rows, ...n)).map((n) => n[0]);
  if (missing.length) throw badRequest(`Missing required column(s): ${missing.join(", ")}`);
  const location = await researchLocation(companyId);
  const errors: ImportResult["errors"] = [];
  const valid = new Map<string, { keyword: string; position: number; url: string | null; searchVolume: number | null; cpc: number | null; difficulty: number | null; etv: number | null }>();
  for (const r of rows) {
    const row = Number(r.__row) || 0;
    try {
      const keyword = col(r, "Keyword").slice(0, 300);
      if (!keyword) throw new Error("Keyword is required");
      const position = numCell(col(r, "Position", "Current position", "Pos."), "Position", { int: true, min: 1 });
      if (position == null) throw new Error("Position is required");
      if (valid.has(keyword.toLowerCase())) throw new Error(`Duplicate keyword "${keyword}"`);
      valid.set(keyword.toLowerCase(), {
        keyword,
        position,
        url: col(r, "URL", "Current URL", "Page") || null,
        searchVolume: numCell(col(r, "Search Volume", "Volume"), "Volume", { int: true }),
        cpc: numCell(col(r, "CPC", "CPC (USD)"), "CPC"),
        difficulty: numCell(col(r, "Keyword Difficulty", "KD", "Difficulty"), "Difficulty", { int: true }),
        etv: numCell(col(r, "Traffic", "Organic traffic"), "Traffic"),
      });
    } catch (e) {
      errors.push({ row, message: (e as Error).message });
    }
  }
  if (dryRun) return { valid: valid.size, failed: errors.length, errors: errors.slice(0, 200) };
  const provider = `${tool.trim().slice(0, 40) || "Import"} (manual)`;
  await db.$transaction([
    db.domainKeyword.deleteMany({ where: { companyId, domain, location } }),
    db.domainKeyword.createMany({ data: [...valid.values()].map((v) => ({ companyId, domain, location, ...v, provider, source: "MANUAL" as const })) }),
  ]);
  await audit({ userId: user.id, action: "competitor.keywords_import", entityType: "DomainKeyword", companyId, summary: `Imported ${valid.size} ranked keywords for ${domain} from ${provider}` });
  return { valid: valid.size, failed: errors.length, errors: errors.slice(0, 200), imported: valid.size };
}

const METRICS = ["organicKeywords", "organicTop3", "organicTop10", "organicTraffic", "organicTrafficValue", "backlinks", "referringDomains", "nofollowBacklinks", "domainRank", "spamScore"] as const;

/**
 * Latest known numbers per domain. Each metric comes from the newest snapshot that has it (within 180 days), so a newer
 * partial entry (e.g. only an Ahrefs DR) doesn't hide yesterday's traffic. When several snapshots contribute, every
 * provider is named and the source is MANUAL if any part was entered by hand (never over-claimed as API data).
 */
export async function latestSnapshots(companyId: string, domains: string[]) {
  const since = new Date(Date.now() - 180 * 864e5);
  const rows = await db.domainSnapshot.findMany({ where: { companyId, domain: { in: domains }, date: { gte: since } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
  const out = new Map<string, typeof rows[number]>();
  for (const d of domains) {
    const mine = rows.filter((r) => r.domain === d);
    if (!mine.length) continue;
    const merged = { ...mine[0] };
    const used = new Set([mine[0].provider]);
    let manual = mine[0].source !== "API";
    for (const k of METRICS) {
      if (merged[k] != null) continue;
      const older = mine.find((r) => r[k] != null);
      if (!older) continue;
      (merged as Record<string, unknown>)[k] = older[k];
      if (k === "domainRank") merged.rankScale = older.rankScale;
      used.add(older.provider);
      if (older.source !== "API") manual = true;
    }
    merged.provider = [...used].join(" + ");
    if (manual) merged.source = "MANUAL";
    out.set(d, merged);
  }
  return out;
}

export async function snapshotHistory(user: SessionUser, companyId: string, domain: string) {
  assertCompany(await getScope(user), companyId);
  // The newest 120 snapshots, oldest first (so the last one really is the latest).
  return (await db.domainSnapshot.findMany({ where: { companyId, domain }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: 120 })).reverse();
}

export async function domainKeywords(user: SessionUser, companyId: string, domain: string, f: { q?: string; maxPosition?: number; take?: number; skip?: number } = {}) {
  assertCompany(await getScope(user), companyId);
  const location = await researchLocation(companyId);
  const where = { companyId, domain, location, ...(f.q ? { keyword: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" as const } } : {}), ...(f.maxPosition ? { position: { lte: f.maxPosition } } : {}) };
  const [items, total] = await Promise.all([
    db.domainKeyword.findMany({ where, orderBy: [{ etv: { sort: "desc", nulls: "last" } }, { searchVolume: { sort: "desc", nulls: "last" } }, { position: "asc" }], take: Math.min(f.take ?? 100, 500), skip: f.skip ?? 0 }),
    db.domainKeyword.count({ where }),
  ]);
  return { location, items, total };
}

export async function domainPages(user: SessionUser, companyId: string, domain: string) {
  assertCompany(await getScope(user), companyId);
  const location = await researchLocation(companyId);
  return db.domainPage.findMany({ where: { companyId, domain, location }, orderBy: [{ etv: { sort: "desc", nulls: "last" } }], take: 100 });
}

export { ownDomains, dateCell };
