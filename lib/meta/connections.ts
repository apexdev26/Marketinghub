import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { can } from "@/lib/auth/permissions";
import { forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { META_PRODUCTS, META_PROVIDERS, metaProductOfProvider } from "./endpoints";
import { discoverPages, linkPage, syncFacebookPage } from "./pages";
import { discoverMetaAdAccounts, linkMetaAdAccount, syncMetaAdAccount } from "./ads";

/** Company's Meta connections, pages and ad accounts (no secrets). */
export async function companyMeta(user: SessionUser, companyId: string) {
  assertCompany(await getScope(user), companyId);
  const [integrations, pages, adAccounts] = await Promise.all([
    db.integration.findMany({ where: { companyId, provider: { in: META_PROVIDERS } }, select: { id: true, provider: true, status: true, externalAccount: true, lastError: true, tokenExpiresAt: true, scopes: true, updatedAt: true } }),
    db.socialAccount.findMany({ where: { companyId }, select: { id: true, platform: true, name: true, url: true, externalId: true, integrationId: true, source: true, isActive: true, followers: true, businessName: true, pageTasks: true, lastSyncedAt: true, lastError: true, unavailableMetrics: true }, orderBy: [{ platform: "asc" }, { name: "asc" }] }),
    db.adAccount.findMany({ where: { companyId, platform: "META" }, orderBy: { createdAt: "asc" } }),
  ]);
  return { integrations: integrations.map((i) => ({ ...i, product: metaProductOfProvider(i.provider) })), pages, adAccounts };
}

async function metaIntegration(user: SessionUser, integrationId: string) {
  if (!can(user.role, "integration.manage")) throw forbidden();
  const i = await db.integration.findUnique({ where: { id: integrationId } });
  if (!i || !i.companyId || !META_PROVIDERS.includes(i.provider)) throw notFound("Meta connection");
  return { ...i, companyId: i.companyId, product: metaProductOfProvider(i.provider)! };
}

export type MetaItem = { kind: "page" | "adaccount" | "instagram"; externalId: string; label: string; detail: string; linked: boolean; linkable: boolean; note?: string };

/** What this Meta login can access, with "already linked" flags. */
export async function discoverMeta(user: SessionUser, integrationId: string): Promise<MetaItem[]> {
  const i = await metaIntegration(user, integrationId);
  if (i.product === "pages") {
    const linked = new Set((await db.socialAccount.findMany({ where: { companyId: i.companyId, platform: "FACEBOOK" }, select: { externalId: true } })).map((a) => a.externalId));
    const pages = await discoverPages(i.id);
    const out: MetaItem[] = [];
    for (const p of pages) {
      const canPost = p.tasks.includes("CREATE_CONTENT") || p.tasks.includes("MANAGE");
      out.push({
        kind: "page",
        externalId: p.id,
        label: p.name,
        detail: [p.business ? `Portfolio: ${p.business.name}` : "No business portfolio", p.category, p.followers != null ? `${p.followers.toLocaleString()} followers` : null].filter(Boolean).join(" · "),
        linked: linked.has(p.id),
        linkable: true,
        note: canPost ? undefined : "Read-only: this login can't create content on the page, so publishing will fail",
      });
      if (p.instagram) out.push({ kind: "instagram", externalId: p.instagram.id, label: `@${p.instagram.username ?? p.instagram.id}`, detail: `Instagram business account linked to ${p.name}`, linked: false, linkable: false, note: "Instagram sync & publishing is prepared but not enabled yet — add it as a manual account for now" });
    }
    return out;
  }
  const linked = new Set((await db.adAccount.findMany({ where: { companyId: i.companyId, platform: "META" }, select: { externalId: true } })).map((a) => a.externalId));
  return (await discoverMetaAdAccounts(i.id)).map((a) => ({ kind: "adaccount" as const, externalId: a.id, label: a.name, detail: [a.id, a.currency, a.status, a.business ? `Portfolio: ${a.business.name}` : null].filter(Boolean).join(" · "), linked: linked.has(a.id), linkable: true }));
}

/** Link a discovered page / ad account (only ones this login can access), then start the first sync in the background. */
export async function linkMeta(user: SessionUser, integrationId: string, externalId: string) {
  const i = await metaIntegration(user, integrationId);
  if (i.product === "pages") {
    const r = await linkPage(i.id, i.companyId, externalId);
    await audit({ userId: user.id, action: "integration.meta_link", entityType: "Integration", entityId: i.id, companyId: i.companyId, summary: `Linked Facebook Page: ${r.label}` });
    syncFacebookPage(r.id).catch(() => {});
    return { id: r.id, kind: "page" };
  }
  const r = await linkMetaAdAccount(i.id, i.companyId, externalId);
  await audit({ userId: user.id, action: "integration.meta_link", entityType: "Integration", entityId: i.id, companyId: i.companyId, summary: `Linked ${META_PRODUCTS.ads.label} account: ${r.label}` });
  syncMetaAdAccount(r.id).catch(() => {});
  return { id: r.id, kind: "adaccount" };
}
