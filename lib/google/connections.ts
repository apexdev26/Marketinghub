import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { GOOGLE_PRODUCTS, productOfProvider, type GoogleProduct, type GoogleSourceKind } from "./endpoints";
import { listGa4Properties, listGbpLocations, listGscSites } from "./clients";
import { syncGa4, syncGbp, syncGsc } from "./sync";
import { discoverGoogleAdsAccounts, linkGoogleAdsAccount, syncGoogleAdsAccount } from "./ads";
import { formatCustomerId } from "@/lib/ads/mappers";

const GOOGLE_PROVIDERS = Object.values(GOOGLE_PRODUCTS).map((p) => p.provider);

/** Company's Google connections and linked properties/sites/locations (no secrets). */
export async function companyGoogle(user: SessionUser, companyId: string) {
  assertCompany(await getScope(user), companyId);
  const [integrations, ga4, gsc, gbp, websites, ads] = await Promise.all([
    db.integration.findMany({ where: { companyId, provider: { in: GOOGLE_PROVIDERS } }, select: { id: true, provider: true, status: true, externalAccount: true, lastError: true, tokenExpiresAt: true, updatedAt: true } }),
    db.analyticsAccount.findMany({ where: { companyId }, include: { website: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    db.searchConsoleAccount.findMany({ where: { companyId }, include: { website: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    db.businessProfile.findMany({ where: { companyId }, orderBy: { createdAt: "asc" } }),
    db.website.findMany({ where: { companyId }, select: { id: true, name: true, url: true } }),
    db.adAccount.findMany({ where: { companyId, platform: "GOOGLE" }, orderBy: { createdAt: "asc" } }),
  ]);
  return { integrations: integrations.map((i) => ({ ...i, product: productOfProvider(i.provider) })), ga4, gsc, gbp, websites, ads };
}

async function integrationFor(user: SessionUser, integrationId: string) {
  if (!can(user.role, "integration.manage")) throw forbidden();
  const i = await db.integration.findUnique({ where: { id: integrationId } });
  if (!i || !i.companyId || !GOOGLE_PROVIDERS.includes(i.provider as (typeof GOOGLE_PROVIDERS)[number])) throw notFound("Google connection");
  return { ...i, companyId: i.companyId, product: productOfProvider(i.provider)! };
}

/** What this Google login can see, with "already linked" flags. */
export async function discover(user: SessionUser, integrationId: string) {
  const i = await integrationFor(user, integrationId);
  if (i.product === "ads") {
    const linked = new Set((await db.adAccount.findMany({ where: { companyId: i.companyId, platform: "GOOGLE" }, select: { externalId: true } })).map((a) => a.externalId));
    return (await discoverGoogleAdsAccounts(i.id)).map((c) => ({ kind: "ads" as const, externalId: c.id, label: c.name, detail: [formatCustomerId(c.id), c.currency, c.manager ? `via manager ${c.manager}` : null].filter(Boolean).join(" · "), linked: linked.has(c.id) }));
  }
  if (i.product === "ga4") {
    const linked = new Set((await db.analyticsAccount.findMany({ where: { companyId: i.companyId }, select: { propertyId: true } })).map((a) => a.propertyId));
    return (await listGa4Properties(i.id)).map((p) => ({ kind: "ga4" as const, externalId: p.propertyId, label: p.displayName, detail: `${p.accountName} · property ${p.propertyId}`, linked: linked.has(p.propertyId) }));
  }
  if (i.product === "gsc") {
    const linked = new Set((await db.searchConsoleAccount.findMany({ where: { companyId: i.companyId }, select: { siteUrl: true } })).map((a) => a.siteUrl));
    return (await listGscSites(i.id)).map((s) => ({ kind: "gsc" as const, externalId: s.siteUrl, label: s.siteUrl, detail: s.permissionLevel, linked: linked.has(s.siteUrl) }));
  }
  const linked = new Set((await db.businessProfile.findMany({ where: { companyId: i.companyId }, select: { externalId: true } })).map((a) => a.externalId));
  return (await listGbpLocations(i.id)).map((l) => ({ kind: "gbp" as const, externalId: l.externalId, label: l.title, detail: [l.address, l.accountName].filter(Boolean).join(" · "), linked: linked.has(l.externalId) }));
}

/** Link a discovered item to the company (only items this Google login actually has access to), then sync. */
export async function linkItem(user: SessionUser, integrationId: string, input: { externalId: string; websiteId?: string | null }) {
  const i = await integrationFor(user, integrationId);
  if (i.product === "ads") {
    const a = await linkGoogleAdsAccount(i.id, i.companyId, input.externalId);
    await audit({ userId: user.id, action: "integration.google_link", entityType: "Integration", entityId: i.id, companyId: i.companyId, summary: `Linked Google Ads account: ${a.label}` });
    syncGoogleAdsAccount(a.id).catch(() => {});
    return { id: a.id, kind: "ads" as const };
  }
  const available = await discover(user, integrationId);
  const item = available.find((a) => a.externalId === input.externalId);
  if (!item) throw badRequest("That property isn't accessible with this Google connection");
  if (input.websiteId && !(await db.website.findFirst({ where: { id: input.websiteId, companyId: i.companyId } }))) throw badRequest("Website does not belong to this company");
  let id: string;
  if (i.product === "ga4") {
    const a = await db.analyticsAccount.upsert({
      where: { companyId_propertyId: { companyId: i.companyId, propertyId: item.externalId } },
      create: { companyId: i.companyId, integrationId: i.id, propertyId: item.externalId, displayName: item.label, accountName: item.detail.split(" · ")[0], websiteId: input.websiteId ?? null },
      update: { integrationId: i.id, isActive: true, displayName: item.label, ...(input.websiteId !== undefined ? { websiteId: input.websiteId } : {}) },
    });
    id = a.id;
  } else if (i.product === "gsc") {
    const a = await db.searchConsoleAccount.upsert({
      where: { companyId_siteUrl: { companyId: i.companyId, siteUrl: item.externalId } },
      create: { companyId: i.companyId, integrationId: i.id, siteUrl: item.externalId, permissionLevel: item.detail, websiteId: input.websiteId ?? null },
      update: { integrationId: i.id, isActive: true, permissionLevel: item.detail, ...(input.websiteId !== undefined ? { websiteId: input.websiteId } : {}) },
    });
    id = a.id;
  } else {
    const a = await db.businessProfile.upsert({
      where: { companyId_externalId: { companyId: i.companyId, externalId: item.externalId } },
      create: { companyId: i.companyId, integrationId: i.id, externalId: item.externalId, name: item.label, source: "API" },
      update: { integrationId: i.id, isActive: true },
    });
    id = a.id;
  }
  await audit({ userId: user.id, action: "integration.google_link", entityType: "Integration", entityId: i.id, companyId: i.companyId, summary: `Linked ${GOOGLE_PRODUCTS[i.product].label}: ${item.label}` });
  // Kick off the first sync in the background (it can take a while for 90 days of data).
  runSync(i.product as GoogleSourceKind, id).catch(() => {});
  return { id, kind: i.product };
}

export function runSync(kind: GoogleSourceKind, id: string) {
  return kind === "ga4" ? syncGa4(id) : kind === "gsc" ? syncGsc(id) : syncGbp(id);
}

type Kind = GoogleSourceKind;
const model = (k: Kind) => (k === "ga4" ? db.analyticsAccount : k === "gsc" ? db.searchConsoleAccount : db.businessProfile) as unknown as {
  findUnique(a: unknown): Promise<{ id: string; companyId: string; integrationId: string | null } | null>;
  update(a: unknown): Promise<unknown>;
  delete(a: unknown): Promise<unknown>;
};

export async function linkedAccount(user: SessionUser, kind: Kind, id: string) {
  const row = await model(kind).findUnique({ where: { id } });
  if (!row) throw notFound("Account");
  assertCompany(await getScope(user), row.companyId);
  return row;
}

export async function syncNow(user: SessionUser, kind: Kind, id: string) {
  const row = await linkedAccount(user, kind, id);
  assertManages(await getScope(user), row.companyId);
  if (!row.integrationId) throw badRequest("This is a manual data source — import a CSV instead of syncing");
  return runSync(kind, id);
}

export async function updateLinked(user: SessionUser, kind: Kind, id: string, data: { websiteId?: string | null; isActive?: boolean }) {
  const row = await linkedAccount(user, kind, id);
  assertManages(await getScope(user), row.companyId);
  if (data.websiteId && !(await db.website.findFirst({ where: { id: data.websiteId, companyId: row.companyId } }))) throw badRequest("Website does not belong to this company");
  await model(kind).update({ where: { id }, data: kind === "gbp" ? { isActive: data.isActive } : data });
}

/** Unlink removes the account and its synced data (Google keeps the source data). */
export async function unlink(user: SessionUser, kind: Kind, id: string) {
  if (!can(user.role, "integration.manage")) throw forbidden();
  const row = await linkedAccount(user, kind, id);
  await model(kind).delete({ where: { id } });
  await audit({ userId: user.id, action: "integration.google_unlink", entityType: kind, entityId: id, companyId: row.companyId, summary: `Unlinked ${GOOGLE_PRODUCTS[kind].label} source and removed its stored data` });
}
