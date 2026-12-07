import "server-only";
import { db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getScope } from "@/lib/auth/scope";
import { badRequest, forbidden } from "@/lib/errors";
import { providerByKey } from "@/lib/integrations/registry";
import { audit } from "./audit";
import { META_PROVIDERS } from "@/lib/meta/endpoints";
import { isSlackWebhook } from "@/lib/integrations/slack";
import { forgetSmtpConfig } from "@/lib/mail";
import { GOOGLE_PRODUCTS } from "@/lib/google/endpoints";
import { disconnectMeta } from "@/lib/meta/oauth";
import { disconnectGoogle } from "@/lib/google/oauth";

/** Providers whose connection is created by an OAuth flow page — never through the generic credential form. */
const GOOGLE_PROVIDERS: string[] = Object.values(GOOGLE_PRODUCTS).map((p) => p.provider);
const OAUTH_MANAGED = new Set([...GOOGLE_PROVIDERS, ...META_PROVIDERS]);

/** Safe view: never includes secrets, only a hint (last 4 chars). */
export async function listIntegrations(user: SessionUser) {
  if (!can(user.role, "integration.view")) throw forbidden();
  const scope = await getScope(user);
  return db.integration.findMany({
    // Managers see global connections and those of their own companies only.
    where: scope.all ? {} : { OR: [{ companyId: null }, { companyId: { in: scope.companyIds } }] },
    orderBy: { createdAt: "asc" },
    include: {
      company: { select: { id: true, name: true } },
      credentials: { select: { key: true, hint: true, updatedAt: true } },
    },
  });
}

export async function saveCredentials(
  user: SessionUser,
  input: { provider: string; companyId?: string | null; label?: string | null; values: Record<string, string> },
) {
  if (!can(user.role, "integration.manage")) throw forbidden();
  const def = providerByKey(input.provider);
  if (!def) throw badRequest("Unknown provider");
  if (OAUTH_MANAGED.has(def.key)) throw badRequest(`${def.name} is connected with ${META_PROVIDERS.includes(def.key) ? "Facebook Login on Settings → Integrations → Meta" : "Google sign-in on Settings → Integrations → Google"}`);
  if (def.scope === "company" && !input.companyId) throw badRequest("Select the company this connection belongs to");
  const companyId = def.scope === "global" ? null : input.companyId!;

  let integration = await db.integration.findFirst({ where: { provider: def.key, companyId } });
  integration ??= await db.integration.create({ data: { provider: def.key, companyId, label: input.label ?? def.name } });

  // Slack: only a real Slack incoming-webhook URL (this URL receives alert text — it must never point elsewhere).
  if (def.key === "slack" && input.values.webhookUrl?.trim() && !isSlackWebhook(input.values.webhookUrl)) throw badRequest("Enter a Slack incoming webhook URL (https://hooks.slack.com/services/…)");
  if (def.key === "smtp" && input.values.port?.trim() && !/^\d{2,5}$/.test(input.values.port.trim())) throw badRequest("Port must be a number such as 587 or 465");
  const allowed = new Set(def.fields.map((f) => f.key));
  Object.keys(input.values).forEach((k) => {
    if (!allowed.has(k)) throw badRequest(`Unknown field ${k}`);
  });
  for (const field of def.fields) {
    const v = input.values[field.key]?.trim();
    if (!v) {
      const exists = await db.apiCredential.findUnique({ where: { integrationId_key: { integrationId: integration.id, key: field.key } } });
      if (!field.optional && !exists) throw badRequest(`${field.label} is required`);
      continue;
    }
    await db.apiCredential.upsert({
      where: { integrationId_key: { integrationId: integration.id, key: field.key } },
      create: { integrationId: integration.id, key: field.key, encrypted: encrypt(v), hint: field.secret ? `••••${v.slice(-4)}` : v.slice(0, 40) },
      update: { encrypted: encrypt(v), hint: field.secret ? `••••${v.slice(-4)}` : v.slice(0, 40) },
    });
  }
  // OAuth providers remain "not configured" until the OAuth flow completes (Phase 3/4).
  const status = def.auth === "oauth2" ? "NOT_CONFIGURED" : "CONNECTED";
  const updated = await db.integration.update({
    where: { id: integration.id },
    data: { label: input.label ?? integration.label, status, lastError: null },
  });
  if (def.key === "smtp") forgetSmtpConfig();
  await audit({ userId: user.id, action: "integration.credentials", entityType: "Integration", entityId: integration.id, companyId, summary: `Updated ${def.name} credentials`, after: { fields: Object.keys(input.values).filter((k) => input.values[k]) } });
  return updated;
}

export async function deleteIntegration(user: SessionUser, id: string) {
  if (!can(user.role, "integration.manage")) throw forbidden();
  const existing = await db.integration.findUnique({ where: { id }, select: { provider: true, companyId: true } });
  // OAuth connections are disconnected properly (token revoked when unshared, linked accounts detached, history kept).
  if (existing?.companyId && META_PROVIDERS.includes(existing.provider)) return disconnectMeta(user.id, id);
  if (existing?.companyId && GOOGLE_PROVIDERS.includes(existing.provider)) return disconnectGoogle(user.id, id);
  const i = await db.integration.delete({ where: { id } });
  if (i.provider === "smtp") forgetSmtpConfig();
  await audit({ userId: user.id, action: "integration.delete", entityType: "Integration", entityId: id, companyId: i.companyId, summary: `Removed ${i.provider} connection` });
}

/** Server-side only: read decrypted credentials for a provider client. */
export async function getCredentials(provider: string, companyId: string | null) {
  const i = await db.integration.findFirst({ where: { provider, companyId }, include: { credentials: true } });
  if (!i) return null;
  return Object.fromEntries(i.credentials.map((c) => [c.key, decrypt(c.encrypted)]));
}
