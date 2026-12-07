import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { ApiError, badRequest, forbidden, notFound } from "@/lib/errors";
import { fetchWithRetry, ProviderError } from "@/lib/integrations/http";
import { audit } from "@/lib/services/audit";
import { M, META_PRODUCTS, META_PROVIDERS, type MetaProduct } from "./endpoints";

export const META_OAUTH_COOKIE = "mh_mauth";
const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const metaRedirectUri = () => `${appUrl()}/api/v1/oauth/meta/callback`;
export const metaConfigured = () => !!(process.env.META_APP_ID && process.env.META_APP_SECRET);

// ───────────── signed, short-lived state cookie (bound to the user who started the flow) ─────────────

type StatePayload = { s: string; c: string; p: MetaProduct[]; u: string; e: number };
const hmacKey = () => createHash("sha256").update(`meta-oauth-state:${process.env.ENCRYPTION_KEY ?? ""}`).digest();
const b64 = (b: Buffer) => b.toString("base64url");

function signState(p: StatePayload) {
  const body = b64(Buffer.from(JSON.stringify(p)));
  return `${body}.${b64(createHmac("sha256", hmacKey()).update(body).digest())}`;
}

export function readMetaState(cookie: string | undefined): StatePayload | null {
  if (!cookie) return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", hmacKey()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as StatePayload;
    return p.e > Date.now() ? p : null;
  } catch {
    return null;
  }
}

export function buildMetaAuth(userId: string, companyId: string, products: MetaProduct[]) {
  if (!metaConfigured()) throw badRequest("Meta app isn't configured. Set META_APP_ID and META_APP_SECRET (see docs/INTEGRATIONS.md).");
  if (!products.length) throw badRequest("Choose at least one Meta product to connect");
  const state = b64(randomBytes(24));
  const scope = [...new Set(products.flatMap((p) => META_PRODUCTS[p].scopes))].join(",");
  const qs = new URLSearchParams({ client_id: process.env.META_APP_ID!, redirect_uri: metaRedirectUri(), state, scope, response_type: "code" });
  return { url: `${M.dialog}?${qs}`, cookie: signState({ s: state, c: companyId, p: products, u: userId, e: Date.now() + 10 * 60_000 }) };
}

/** Callback outcome codes → the only error texts the Meta settings page will show. */
export const META_AUTH_ERRORS = {
  denied: "Facebook access was not granted.",
  incomplete: "Facebook sign-in did not complete. Please try again.",
  state: "This sign-in link has expired or was already used. Please start the connection again.",
  user: "The Meta connection was started by a different user. Please start it again yourself.",
  token: "Meta didn't accept this login for our app (invalid, expired or issued to a different app).",
  meta: "Meta rejected the connection request. Please try again, or check the app's settings on developers.facebook.com.",
  failed: "The Meta connection could not be completed. Please try again.",
} as const;
export type MetaAuthError = keyof typeof META_AUTH_ERRORS;

// ───────────── Graph API calls ─────────────

export class MetaError extends ProviderError {
  constructor(status: number, message: string, public code?: number, public subcode?: number) {
    super("Meta", status, message);
  }
  /** Token invalid / expired / revoked (OAuthException 190, or 102 session errors). */
  get tokenInvalid() {
    return this.code === 190 || this.code === 102;
  }
  /** Invalid parameter — e.g. an insights metric that doesn't exist (any more) for this object. */
  get invalidParam() {
    return this.code === 100;
  }
}

const proof = (token: string) => createHmac("sha256", process.env.META_APP_SECRET ?? "").update(token).digest("hex");

type MetaInit = { method?: "GET" | "POST" | "DELETE"; params?: Record<string, string | number | boolean | undefined>; form?: FormData; retries?: number };

/**
 * Authenticated Graph call. `path` is relative to the Graph root (e.g. "/me/accounts") or a full paging URL that
 * Meta returned — full URLs are only followed when they point at the Graph host, so a token is never sent elsewhere.
 * Publishing calls pass retries: 0 so a timeout can never create a duplicate post.
 */
export async function metaFetch<T = unknown>(token: string, path: string, init: MetaInit = {}, base: string = M.graph): Promise<T> {
  let url: URL;
  if (/^https?:\/\//.test(path)) {
    url = new URL(path);
    const allowed = [new URL(M.graph).origin, new URL(M.video).origin];
    if (!allowed.includes(url.origin)) throw new ProviderError("Meta", 400, "Refusing to follow a paging link outside the Graph API");
  } else url = new URL(`${base}${path}`);
  const method = init.method ?? (init.form ? "POST" : "GET");
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(init.params ?? {})) if (v !== undefined) params[k] = String(v);
  params.access_token = token;
  if (process.env.META_APP_SECRET) params.appsecret_proof = proof(token);
  let body: BodyInit | undefined;
  if (method === "GET" || method === "DELETE") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else if (init.form) {
    for (const [k, v] of Object.entries(params)) init.form.set(k, v);
    body = init.form;
  } else body = new URLSearchParams(params);
  const res = await fetchWithRetry("Meta", url.toString(), { method, body }, { retries: init.retries ?? (method === "GET" ? 2 : 0), timeoutMs: init.form ? 300_000 : 60_000 });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_subcode?: number; type?: string } } & T;
  if (!res.ok || json?.error) {
    const e = json?.error;
    throw new MetaError(res.status, `Meta: ${e?.message ?? `HTTP ${res.status}`}`, e?.code, e?.error_subcode);
  }
  return json as T;
}

/**
 * Follow `paging.next` up to `max` rows. With `strict`, more rows than `max` is an error instead of a silent cut —
 * used where a partial list would be stored as complete (ads metrics, "not returned → removed" flags).
 */
export async function metaPaged<T>(token: string, path: string, params: MetaInit["params"], max = 2000, strict = false): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined;
  let first = true;
  while (first || next) {
    const r: { data?: T[]; paging?: { next?: string } } = first ? await metaFetch(token, path, { params }) : await metaFetch(token, next!);
    first = false;
    out.push(...(r.data ?? []));
    next = r.paging?.next;
    if (next && out.length >= max) {
      if (strict) throw new ProviderError("Meta", 413, `Meta returned more than ${max.toLocaleString("en")} rows for ${path.split("?")[0]} — the sync was stopped so partial data isn't stored. Lower ADS_BACKFILL_DAYS or contact support.`);
      next = undefined;
    }
  }
  return out.slice(0, max);
}

// ───────────── tokens ─────────────

type TokenResponse = { access_token: string; token_type?: string; expires_in?: number };

async function exchange(params: Record<string, string>): Promise<TokenResponse> {
  const url = new URL(`${M.graph}/oauth/access_token`);
  for (const [k, v] of Object.entries({ client_id: process.env.META_APP_ID ?? "", client_secret: process.env.META_APP_SECRET ?? "", ...params })) url.searchParams.set(k, v);
  const res = await fetchWithRetry("Meta OAuth", url.toString(), {}, { retries: 1, timeoutMs: 20_000 });
  const json = (await res.json().catch(() => ({}))) as TokenResponse & { error?: { message?: string; code?: number } };
  if (!res.ok || json.error || !json.access_token) throw new MetaError(res.status, `Meta: ${json.error?.message ?? `HTTP ${res.status}`}`, json.error?.code);
  return json;
}

/** Inspect a token with the app token: validity, granted scopes, expiry (0 = never expires), owning user. */
export async function inspectToken(token: string) {
  const appToken = `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;
  const r = await metaFetch<{ data?: { is_valid?: boolean; scopes?: string[]; expires_at?: number; data_access_expires_at?: number; user_id?: string; app_id?: string; type?: string } }>(appToken, "/debug_token", { params: { input_token: token } });
  const d = r.data ?? {};
  if (!d.is_valid) throw badRequest("Meta reports this access token as invalid or expired");
  // Fail closed: the token must be issued to OUR app, and be a person's or system user's token (not a Page token).
  if (!d.app_id || d.app_id !== process.env.META_APP_ID) throw badRequest("This access token belongs to a different Meta app");
  if (d.type && d.type !== "USER" && d.type !== "SYSTEM_USER") throw badRequest("Use a user or system-user access token (not a Page or app token)");
  return { scopes: d.scopes ?? [], expiresAt: d.expires_at ? new Date(d.expires_at * 1000) : null, userId: d.user_id ?? null, type: d.type ?? null };
}

async function storeConnection(userId: string, companyId: string, products: MetaProduct[], token: string, how: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (user?.role !== "SUPER_ADMIN") throw forbidden();
  const company = await db.company.findFirst({ where: { id: companyId, archivedAt: null }, select: { id: true } });
  if (!company) throw badRequest("Company not found");
  const info = await inspectToken(token);
  let name: string | null = null;
  try {
    name = (await metaFetch<{ name?: string }>(token, "/me", { params: { fields: "id,name" } })).name ?? null;
  } catch {
    /* optional */
  }
  const granted = new Set(info.scopes);
  const connected: MetaProduct[] = [];
  const missing: MetaProduct[] = [];
  for (const p of products) {
    const def = META_PRODUCTS[p];
    if (!def.required.every((s) => granted.has(s))) {
      missing.push(p);
      continue;
    }
    let integ = await db.integration.findFirst({ where: { provider: def.provider, companyId } });
    integ ??= await db.integration.create({ data: { provider: def.provider, companyId, label: def.label } });
    await db.apiCredential.upsert({
      where: { integrationId_key: { integrationId: integ.id, key: "userToken" } },
      create: { integrationId: integ.id, key: "userToken", encrypted: encrypt(token), hint: "••••" + token.slice(-4) },
      update: { encrypted: encrypt(token), hint: "••••" + token.slice(-4) },
    });
    await db.integration.update({ where: { id: integ.id }, data: { status: "CONNECTED", externalAccount: name, scopes: [...granted], tokenExpiresAt: info.expiresAt, lastError: null, settings: { tokenType: info.type, how } } });
    connected.push(p);
  }
  await audit({ userId, action: "integration.meta_connect", entityType: "Integration", companyId, summary: `Connected Meta (${name ?? "account"}, ${how}): ${connected.map((p) => META_PRODUCTS[p].label).join(", ") || "nothing granted"}` });
  return { companyId, connected, missing, name };
}

/** OAuth callback: verify state, exchange the code, upgrade to a long-lived (≈60 day) token, store it encrypted. */
export async function completeMetaAuth(opts: { code: string; state: string; cookie: string | undefined; userId: string }) {
  const st = readMetaState(opts.cookie);
  if (!st || st.s !== opts.state) throw new ApiError(400, "This sign-in link has expired or was already used. Please start the connection again.");
  if (st.u !== opts.userId) throw forbidden("The Meta connection was started by a different user");
  const short = await exchange({ redirect_uri: metaRedirectUri(), code: opts.code });
  const long = await exchange({ grant_type: "fb_exchange_token", fb_exchange_token: short.access_token }).catch(() => short);
  return storeConnection(opts.userId, st.c, st.p, long.access_token, "Facebook Login");
}

/** Alternative to OAuth: a Business Manager system-user token (doesn't expire; recommended for agencies). */
export async function connectMetaToken(userId: string, companyId: string, products: MetaProduct[], token: string) {
  if (!metaConfigured()) throw badRequest("Meta app isn't configured. Set META_APP_ID and META_APP_SECRET first.");
  if (!products.length) throw badRequest("Choose at least one Meta product to connect");
  return storeConnection(userId, companyId, products, token.trim(), "access token");
}

/** Decrypted user/system-user token for a Meta connection. */
export async function userToken(integrationId: string) {
  const integ = await db.integration.findUnique({ where: { id: integrationId }, include: { credentials: true } });
  if (!integ || !META_PROVIDERS.includes(integ.provider)) throw notFound("Meta connection");
  const cred = integ.credentials.find((c) => c.key === "userToken");
  if (!cred) throw new ProviderError("Meta", 401, "Meta connection needs to be reconnected (no token).");
  if (integ.status === "EXPIRED" || (integ.tokenExpiresAt && integ.tokenExpiresAt < new Date())) {
    if (integ.status !== "EXPIRED") await markMetaExpired(integrationId, "Access token expired");
    throw new ProviderError("Meta", 401, "The Meta connection has expired — a Super Admin needs to reconnect it.");
  }
  return decrypt(cred.encrypted);
}

/** Token rejected by Meta: mark the connection expired and tell the admins once. */
export async function markMetaExpired(integrationId: string, message: string) {
  const integ = await db.integration.findUnique({ where: { id: integrationId } });
  if (!integ) return;
  await db.integration.update({ where: { id: integrationId }, data: { status: "EXPIRED", lastError: message.slice(0, 500) } });
  if (integ.status === "EXPIRED") return;
  const admins = await db.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select: { id: true } });
  if (admins.length)
    await db.notification.createMany({
      data: admins.map((a) => ({ userId: a.id, companyId: integ.companyId, type: "SYSTEM" as const, title: `Meta connection expired: ${integ.label ?? integ.provider}`, body: "Access was revoked or expired. Reconnect it in Settings → Integrations → Meta.", link: `/settings/integrations/meta${integ.companyId ? `?companyId=${integ.companyId}` : ""}` })),
    });
}

/** Run a Graph call with a connection's user token; a token rejection marks the connection expired. */
export async function withUserToken<T>(integrationId: string, fn: (token: string) => Promise<T>): Promise<T> {
  const token = await userToken(integrationId);
  try {
    return await fn(token);
  } catch (e) {
    if (e instanceof MetaError && e.tokenInvalid) await markMetaExpired(integrationId, e.message);
    else if (e instanceof MetaError && (e.code === 10 || e.code === 200)) await db.integration.update({ where: { id: integrationId }, data: { lastError: e.message.slice(0, 500) } });
    throw e;
  }
}

export async function disconnectMeta(userId: string, integrationId: string) {
  const integ = await db.integration.findUnique({ where: { id: integrationId }, include: { credentials: true } });
  if (!integ || !integ.companyId || !META_PROVIDERS.includes(integ.provider)) throw notFound("Meta connection");
  const cred = integ.credentials.find((c) => c.key === "userToken");
  if (cred) {
    // One login can back both products (and other companies): only revoke when nothing else uses the same token.
    const token = decrypt(cred.encrypted);
    const others = await db.apiCredential.findMany({ where: { key: "userToken", integrationId: { not: integrationId }, integration: { provider: { in: META_PROVIDERS } } }, select: { encrypted: true } });
    const shared = others.some((o) => {
      try {
        return decrypt(o.encrypted) === token;
      } catch {
        return false;
      }
    });
    if (!shared) await metaFetch(token, "/me/permissions", { method: "DELETE" }).catch(() => {});
  }
  await db.$transaction([
    db.socialAccount.updateMany({ where: { integrationId }, data: { integrationId: null, pageToken: null, isActive: false } }),
    db.adAccount.updateMany({ where: { integrationId }, data: { integrationId: null, isActive: false } }),
    db.integration.delete({ where: { id: integrationId } }),
  ]);
  await audit({ userId, action: "integration.meta_disconnect", entityType: "Integration", entityId: integrationId, companyId: integ.companyId, summary: `Disconnected ${integ.label ?? integ.provider} (${integ.externalAccount ?? "Meta"}); historical data kept` });
}
