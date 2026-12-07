import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope, type Scope } from "@/lib/auth/scope";
import { badRequest, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { hostOf, normalizeDomain } from "./domains";

export type CompetitorInput = {
  companyId?: string;
  websiteId?: string | null;
  name?: string;
  domain?: string;
  notes?: string | null;
  facebookPageId?: string | null;
  facebookPageName?: string | null;
  adSearchTerms?: string | null;
  adCountries?: string[];
  googleAdvertiserId?: string | null;
  brandTerms?: string[];
  isActive?: boolean;
};

export const competitorScope = (scope: Scope, companyId?: string): Prisma.CompetitorWhereInput => ({
  AND: [scope.all ? {} : { companyId: { in: scope.companyIds } }, companyId ? { companyId } : {}, { company: { archivedAt: null } }],
});

/** The company's own domains (its websites + the company website field). */
export async function ownDomains(companyId: string) {
  const [c, sites] = await Promise.all([
    db.company.findUnique({ where: { id: companyId }, select: { website: true } }),
    db.website.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, url: true } }),
  ]);
  const list = sites.map((s) => ({ websiteId: s.id as string | null, name: s.name, domain: hostOf(s.url), url: s.url }));
  if (c?.website && !list.some((l) => l.domain === hostOf(c.website!))) list.push({ websiteId: null, name: "Company website", domain: hostOf(c.website), url: c.website });
  return list;
}

export async function listCompetitors(user: SessionUser, companyId?: string, opts: { includeInactive?: boolean } = {}) {
  const scope = await getScope(user);
  if (companyId) assertCompany(scope, companyId);
  return db.competitor.findMany({
    where: { AND: [competitorScope(scope, companyId), opts.includeInactive ? {} : { isActive: true }] },
    include: { company: { select: { id: true, name: true } }, website: { select: { id: true, name: true, url: true } }, _count: { select: { ads: true } } },
    orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
  });
}

export async function getCompetitor(user: SessionUser, id: string) {
  const c = await db.competitor.findUnique({ where: { id }, include: { company: { select: { id: true, name: true, targetCountry: true, archivedAt: true } }, website: { select: { id: true, name: true, url: true } } } });
  if (!c || c.company.archivedAt) throw notFound("Competitor");
  assertCompany(await getScope(user), c.companyId);
  return c;
}

/** Load for a change that needs manager rights (edits, paid provider calls). */
export async function managedCompetitor(user: SessionUser, id: string) {
  const c = await getCompetitor(user, id);
  assertManages(await getScope(user), c.companyId);
  return c;
}

const pageId = (v: string | null | undefined) => {
  if (!v) return null;
  const s = v.trim();
  if (!/^\d{5,20}$/.test(s)) throw badRequest("Facebook Page ID must be the numeric page id (find it on the page's About → Page transparency, or in the Ad Library URL)");
  return s;
};
const advertiserId = (v: string | null | undefined) => {
  if (!v) return null;
  const s = v.trim().toUpperCase();
  if (!/^AR\d{10,30}$/.test(s)) throw badRequest("Google advertiser ID looks like AR01234567890123456789 (from the Transparency Center URL)");
  return s;
};
const countries = (list?: string[]) => {
  const out = [...new Set((list ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (out.some((c) => !/^[A-Z]{2}$/.test(c))) throw badRequest("Use 2-letter country codes, e.g. GB, DE, FR");
  return out.slice(0, 30);
};

async function checkWebsite(companyId: string, websiteId: string | null | undefined) {
  if (!websiteId) return null;
  const w = await db.website.findFirst({ where: { id: websiteId, companyId } });
  if (!w) throw badRequest("Website does not belong to this company");
  return w.id;
}

export async function createCompetitor(user: SessionUser, input: CompetitorInput & { companyId: string; name: string; domain: string }) {
  assertManages(await getScope(user), input.companyId);
  const company = await db.company.findFirst({ where: { id: input.companyId, archivedAt: null } });
  if (!company) throw notFound("Company");
  let domain: string;
  try {
    domain = normalizeDomain(input.domain);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  if ((await ownDomains(input.companyId)).some((o) => o.domain === domain)) throw badRequest("That's one of this company's own websites — add it under Websites instead");
  if (await db.competitor.findUnique({ where: { companyId_domain: { companyId: input.companyId, domain } } })) throw badRequest(`${domain} is already a competitor of ${company.name}`);
  const c = await db.competitor.create({
    data: {
      companyId: input.companyId,
      websiteId: await checkWebsite(input.companyId, input.websiteId),
      name: input.name.trim(),
      domain,
      notes: input.notes ?? null,
      facebookPageId: pageId(input.facebookPageId),
      facebookPageName: input.facebookPageName ?? null,
      adSearchTerms: input.adSearchTerms?.trim() || null,
      adCountries: countries(input.adCountries),
      googleAdvertiserId: advertiserId(input.googleAdvertiserId),
      brandTerms: (input.brandTerms ?? []).slice(0, 20),
      createdById: user.id,
    },
  });
  await audit({ userId: user.id, action: "competitor.create", entityType: "Competitor", entityId: c.id, companyId: c.companyId, summary: `Added competitor ${c.name} (${domain})` });
  return c;
}

export async function updateCompetitor(user: SessionUser, id: string, input: CompetitorInput) {
  const c = await managedCompetitor(user, id);
  const data: Prisma.CompetitorUncheckedUpdateInput = {};
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.domain !== undefined) {
    let d: string;
    try {
      d = normalizeDomain(input.domain);
    } catch (e) {
      throw badRequest((e as Error).message);
    }
    if (d !== c.domain) {
      if ((await ownDomains(c.companyId)).some((o) => o.domain === d)) throw badRequest("That's one of this company's own websites");
      if (await db.competitor.findUnique({ where: { companyId_domain: { companyId: c.companyId, domain: d } } })) throw badRequest(`${d} is already a competitor`);
      data.domain = d;
    }
  }
  if (input.websiteId !== undefined) data.websiteId = await checkWebsite(c.companyId, input.websiteId);
  if (input.notes !== undefined) data.notes = input.notes;
  if (input.facebookPageId !== undefined) data.facebookPageId = pageId(input.facebookPageId);
  if (input.facebookPageName !== undefined) data.facebookPageName = input.facebookPageName;
  if (input.adSearchTerms !== undefined) data.adSearchTerms = input.adSearchTerms?.trim() || null;
  if (input.adCountries !== undefined) data.adCountries = countries(input.adCountries);
  if (input.googleAdvertiserId !== undefined) data.googleAdvertiserId = advertiserId(input.googleAdvertiserId);
  if (input.brandTerms !== undefined) data.brandTerms = input.brandTerms.slice(0, 20);
  if (input.isActive !== undefined) data.isActive = input.isActive;
  const after = await db.competitor.update({ where: { id }, data });
  await audit({ userId: user.id, action: "competitor.update", entityType: "Competitor", entityId: id, companyId: c.companyId, summary: `Updated competitor ${after.name}`, before: { domain: c.domain, isActive: c.isActive }, after: { domain: after.domain, isActive: after.isActive } });
  return after;
}

/** Deletes the competitor and its ads/rank history. Domain research rows (snapshots, keywords) are kept for history. */
export async function deleteCompetitor(user: SessionUser, id: string) {
  const c = await managedCompetitor(user, id);
  await db.competitor.delete({ where: { id } });
  await audit({ userId: user.id, action: "competitor.delete", entityType: "Competitor", entityId: id, companyId: c.companyId, summary: `Removed competitor ${c.name} (${c.domain})` });
  return { ok: true };
}

/** Domains a user may research for a company: its own sites and its competitors (research is always company-scoped). */
export async function assertCompanyDomain(companyId: string, domain: string) {
  const own = await ownDomains(companyId);
  if (own.some((o) => o.domain === domain)) return { kind: "own" as const };
  const comp = await db.competitor.findUnique({ where: { companyId_domain: { companyId, domain } } });
  if (comp) return { kind: "competitor" as const, competitor: comp };
  throw badRequest(`${domain} isn't one of this company's websites or competitors — add it as a competitor first`);
}
