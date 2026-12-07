import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { col, hasCol, numCell, type ImportResult } from "@/lib/manual-import";
import { backlinkTarget, hostOf } from "./domains";
import { anchors, backlinkList, backlinkSummary, PROVIDER, referringDomains } from "./provider";
import { ownDomains } from "./competitors";

const LIMIT = 1000;

/** Run the backlink checker for any domain or URL (provider credits → managers only). */
export async function runBacklinkCheck(user: SessionUser, companyId: string, input: string) {
  assertManages(await getScope(user), companyId);
  let t: ReturnType<typeof backlinkTarget>;
  try {
    t = backlinkTarget(input);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  const check = await db.backlinkCheck.create({ data: { companyId, target: t.target, targetType: t.type, provider: PROVIDER, source: "API", status: "RUNNING", createdById: user.id } });
  try {
    const [summary, list, refs, anchorRows] = await Promise.all([backlinkSummary(t.target, t.type), backlinkList(t.target, LIMIT), referringDomains(t.target, LIMIT), anchors(t.target, 100)]);
    await db.$transaction([
      db.backlinkCheck.update({ where: { id: check.id }, data: { status: "COMPLETED", summary: JSON.parse(JSON.stringify({ ...summary, linksFetched: list.links.length, linksTotal: list.total, domainsFetched: refs.domains.length, domainsTotal: refs.total })), anchors: anchorRows, truncated: (list.total ?? 0) > list.links.length || (refs.total ?? 0) > refs.domains.length } }),
      db.backlinkCheckLink.createMany({ data: list.links.map((l) => ({ checkId: check.id, ...l, urlFrom: l.urlFrom.slice(0, 2000), urlTo: l.urlTo.slice(0, 2000), anchor: l.anchor?.slice(0, 500) ?? null })) }),
      db.backlinkCheckDomain.createMany({ data: refs.domains.map((d) => ({ checkId: check.id, ...d })), skipDuplicates: true }),
    ]);
  } catch (e) {
    await db.backlinkCheck.update({ where: { id: check.id }, data: { status: "FAILED", error: (e as Error).message.slice(0, 500) } });
    throw e;
  }
  await audit({ userId: user.id, action: "backlinks.check", entityType: "BacklinkCheck", entityId: check.id, companyId, summary: `Backlink check for ${t.target} (${PROVIDER})` });
  return { id: check.id };
}

export async function listChecks(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  if (companyId) assertCompany(scope, companyId);
  return db.backlinkCheck.findMany({
    where: { AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }] },
    select: { id: true, companyId: true, target: true, targetType: true, provider: true, source: true, status: true, summary: true, error: true, truncated: true, createdAt: true, company: { select: { name: true } }, createdBy: { select: { fullName: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

export type LinkFilter = { q?: string; follow?: "dofollow" | "nofollow"; state?: "new" | "lost" | "live"; domain?: string; take?: number; skip?: number };

export async function getCheck(user: SessionUser, id: string, f: LinkFilter = {}) {
  const check = await db.backlinkCheck.findUnique({ where: { id }, include: { company: { select: { id: true, name: true } }, createdBy: { select: { fullName: true } } } });
  if (!check) throw notFound("Backlink check");
  assertCompany(await getScope(user), check.companyId);
  const where: Prisma.BacklinkCheckLinkWhereInput = { checkId: id };
  if (f.q) where.OR = [{ urlFrom: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }, { anchor: { contains: f.q.replace(/\u0000/g, ""), mode: "insensitive" } }];
  if (f.follow) where.dofollow = f.follow === "dofollow";
  if (f.state === "new") where.isNew = true;
  if (f.state === "lost") where.isLost = true;
  if (f.state === "live") where.isLost = false;
  if (f.domain) where.domainFrom = f.domain;
  const [links, total, counts, domains] = await Promise.all([
    db.backlinkCheckLink.findMany({ where, orderBy: [{ domainFromRank: { sort: "desc", nulls: "last" } }, { urlFrom: "asc" }], take: Math.min(f.take ?? 100, 500), skip: f.skip ?? 0 }),
    db.backlinkCheckLink.count({ where }),
    db.backlinkCheckLink.groupBy({ by: ["dofollow", "isNew", "isLost"], where: { checkId: id }, _count: true }),
    db.backlinkCheckDomain.findMany({ where: { checkId: id }, orderBy: [{ rank: { sort: "desc", nulls: "last" } }, { domain: "asc" }], take: 200 }),
  ]);
  const sum = (p: (c: (typeof counts)[number]) => boolean) => counts.filter(p).reduce((a, c) => a + c._count, 0);
  return {
    check,
    links,
    total,
    // Counts over the links fetched for this check (the provider's full totals are in `summary`).
    breakdown: { fetched: sum(() => true), dofollow: sum((c) => c.dofollow === true), nofollow: sum((c) => c.dofollow === false), unknownFollow: sum((c) => c.dofollow == null), new: sum((c) => c.isNew), lost: sum((c) => c.isLost) },
    domains,
  };
}

export async function deleteCheck(user: SessionUser, id: string) {
  const c = await db.backlinkCheck.findUnique({ where: { id } });
  if (!c) throw notFound("Backlink check");
  assertManages(await getScope(user), c.companyId);
  await db.backlinkCheck.delete({ where: { id } });
  return { ok: true };
}

/**
 * Backlink export from Ahrefs / Semrush / Majestic / Search Console → a MANUAL check labelled with the tool.
 * Required: Referring page URL (or Source URL / URL From / Linking page). Optional: Target URL, Anchor, Nofollow / Link
 * type, Domain rating / Page ascore, First seen, Last seen, Lost.
 */
export async function importBacklinkCheck(user: SessionUser, companyId: string, input: { target: string; tool: string }, rows: Record<string, string>[], dryRun: boolean): Promise<ImportResult> {
  assertCompany(await getScope(user), companyId);
  let t: ReturnType<typeof backlinkTarget>;
  try {
    t = backlinkTarget(input.target);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  if (rows.length > 50000) throw badRequest("Import is limited to 50,000 rows");
  const SRC = ["Referring page URL", "Source url", "Source URL", "URL From", "Linking page", "Referring page"];
  if (!hasCol(rows, ...SRC)) throw badRequest("Missing required column: Referring page URL (or Source URL)");
  const errors: ImportResult["errors"] = [];
  const links: Prisma.BacklinkCheckLinkCreateManyInput[] = [];
  const seen = new Set<string>();
  const date = (v: string) => {
    if (!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  for (const r of rows) {
    const row = Number(r.__row) || 0;
    try {
      const urlFrom = col(r, ...SRC);
      if (!/^https?:\/\//i.test(urlFrom)) throw new Error(`"${urlFrom}" isn't a URL`);
      const urlTo = col(r, "Target URL", "Destination url", "URL To", "Target page") || "";
      const key = `${urlFrom}|${urlTo}`;
      if (seen.has(key)) continue; // exports often repeat a link per anchor/attribute — keep one
      seen.add(key);
      const nofollowRaw = col(r, "Nofollow", "Link type", "Type", "Rel").toLowerCase();
      const dofollow = nofollowRaw ? !/(nofollow|true|ugc|sponsored)/.test(nofollowRaw) || /dofollow|^false$/.test(nofollowRaw) : null;
      links.push({
        checkId: "",
        urlFrom: urlFrom.slice(0, 2000),
        domainFrom: hostOf(urlFrom),
        urlTo: urlTo.slice(0, 2000),
        anchor: col(r, "Anchor", "Anchor text", "Anchor and target URL")?.slice(0, 500) || null,
        dofollow,
        rel: nofollowRaw ? [nofollowRaw.slice(0, 40)] : [],
        domainFromRank: numCell(col(r, "Domain rating", "Domain Rating", "DR", "Domain ascore", "Page ascore", "Trust Flow"), "Rating", { int: true }),
        firstSeen: date(col(r, "First seen", "First Seen", "First indexed")),
        lastSeen: date(col(r, "Last seen", "Last Seen", "Last check")),
        isLost: !!date(col(r, "Lost", "Lost date")) || /lost/i.test(col(r, "Status")),
        isNew: /new/i.test(col(r, "Status")),
      });
    } catch (e) {
      errors.push({ row, message: (e as Error).message });
    }
  }
  if (dryRun) return { valid: links.length, failed: errors.length, errors: errors.slice(0, 200) };
  const byDomain = new Map<string, { backlinks: number; dofollow: number; rank: number | null }>();
  for (const l of links) {
    const e = byDomain.get(l.domainFrom) ?? { backlinks: 0, dofollow: 0, rank: null };
    e.backlinks++;
    if (l.dofollow) e.dofollow++;
    if (l.domainFromRank != null) e.rank = Math.max(e.rank ?? 0, l.domainFromRank);
    byDomain.set(l.domainFrom, e);
  }
  const tool = `${input.tool.trim().slice(0, 40) || "Import"} (manual)`;
  const anchorCount = new Map<string, number>();
  links.forEach((l) => l.anchor && anchorCount.set(l.anchor, (anchorCount.get(l.anchor) ?? 0) + 1));
  // One transaction: a check is never left "completed" with only part of its links.
  const check = await db.$transaction(async (tx) => {
  const c = await tx.backlinkCheck.create({
    data: {
      companyId,
      target: t.target,
      targetType: t.type,
      provider: tool,
      source: "MANUAL",
      status: "COMPLETED",
      createdById: user.id,
      summary: { backlinks: links.length, referringDomains: byDomain.size, linksFetched: links.length, domainsFetched: byDomain.size, fromImport: true },
      anchors: [...anchorCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([anchor, backlinks]) => ({ anchor, backlinks, referringDomains: null, nofollowDomains: null })),
    },
  });
  await tx.backlinkCheckLink.createMany({ data: links.map((l) => ({ ...l, checkId: c.id })) });
  await tx.backlinkCheckDomain.createMany({ data: [...byDomain.entries()].map(([domain, v]) => ({ checkId: c.id, domain, ...v })) });
  return c;
  }, { timeout: 120_000 });
  await audit({ userId: user.id, action: "backlinks.import", entityType: "BacklinkCheck", entityId: check.id, companyId, summary: `Imported ${links.length} backlinks for ${t.target} from ${tool}` });
  return { valid: links.length, failed: errors.length, errors: errors.slice(0, 200), imported: links.length };
}

/**
 * Link gap / competitor backlink discovery: domains linking to the competitors (latest check of each) that don't link
 * to us (latest check of our domain). Requires a check of our own domain so "doesn't link to us" is known, not assumed.
 */
export async function linkGap(user: SessionUser, companyId: string, ours: string, competitors: string[]) {
  assertCompany(await getScope(user), companyId);
  const latest = async (target: string) => db.backlinkCheck.findFirst({ where: { companyId, target, status: "COMPLETED" }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, provider: true, truncated: true } });
  const our = await latest(ours);
  if (!our) throw badRequest(`Run a backlink check for ${ours} first, so domains already linking to you are excluded`);
  const theirs = (await Promise.all(competitors.slice(0, 5).map(async (c) => ({ domain: c, check: await latest(c) })))).filter((x) => x.check);
  if (!theirs.length) throw badRequest("Run a backlink check for at least one competitor first");
  const ourDomains = new Set((await db.backlinkCheckDomain.findMany({ where: { checkId: our.id }, select: { domain: true } })).map((d) => d.domain));
  const ownSites = new Set((await ownDomains(companyId)).map((o) => o.domain));
  const gap = new Map<string, { domain: string; rank: number | null; linksTo: string[]; backlinks: number }>();
  for (const t of theirs) {
    const rows = await db.backlinkCheckDomain.findMany({ where: { checkId: t.check!.id, lostDate: null } });
    for (const r of rows) {
      if (ourDomains.has(r.domain) || ownSites.has(r.domain) || competitors.includes(r.domain)) continue;
      const e = gap.get(r.domain) ?? { domain: r.domain, rank: r.rank, linksTo: [], backlinks: 0 };
      e.linksTo.push(t.domain);
      e.backlinks += r.backlinks ?? 0;
      e.rank = Math.max(e.rank ?? 0, r.rank ?? 0) || e.rank;
      gap.set(r.domain, e);
    }
  }
  const existing = new Set((await db.backlink.findMany({ where: { companyId }, select: { refDomain: true } })).map((b) => b.refDomain));
  return {
    ours: our,
    competitors: theirs.map((t) => ({ domain: t.domain, checkedAt: t.check!.createdAt, provider: t.check!.provider, truncated: t.check!.truncated })),
    truncated: our.truncated || theirs.some((t) => t.check!.truncated),
    rows: [...gap.values()].map((g) => ({ ...g, alreadyProspect: existing.has(g.domain) })).sort((a, b) => b.linksTo.length - a.linksTo.length || (b.rank ?? 0) - (a.rank ?? 0)).slice(0, 1000),
  };
}

/** Turn link-gap domains into outreach prospects in the Backlinks tracker (status PROSPECT_IDENTIFIED). */
export async function addProspects(user: SessionUser, companyId: string, websiteId: string | null, domains: string[]) {
  assertCompany(await getScope(user), companyId);
  const site = websiteId ? await db.website.findFirst({ where: { id: websiteId, companyId } }) : null;
  if (websiteId && !site) throw badRequest("Website does not belong to this company");
  const company = await db.company.findUnique({ where: { id: companyId }, select: { website: true } });
  const dest = site?.url ?? company?.website;
  if (!dest) throw badRequest("Choose the client website the links should point to");
  let created = 0;
  for (const d of [...new Set(domains)].slice(0, 200)) {
    const domain = hostOf(d);
    const sourceUrl = `https://${domain}/`;
    const exists = await db.backlink.findFirst({ where: { companyId, refDomain: domain } });
    if (exists) continue;
    await db.backlink.create({ data: { companyId, websiteId: site?.id ?? null, sourceUrl, refDomain: domain, destinationUrl: dest, status: "PROSPECT_IDENTIFIED", campaignType: "Competitor link gap", notes: "Found linking to a competitor (link gap)", source: "MANUAL" } });
    created++;
  }
  await audit({ userId: user.id, action: "backlinks.prospects", entityType: "Backlink", companyId, summary: `Added ${created} link-gap prospects to outreach` });
  return { created };
}
