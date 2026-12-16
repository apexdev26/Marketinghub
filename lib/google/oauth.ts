import "server-only";
import { getBranding } from "@/lib/branding";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { ApiError, badRequest, forbidden, notFound } from "@/lib/errors";
import { fetchWithRetry, ProviderError } from "@/lib/integrations/http";
import { audit } from "@/lib/services/audit";
import { G, GOOGLE_PRODUCTS, type GoogleProduct } from "./endpoints";

export const OAUTH_COOKIE = "mh_goauth";
const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const redirectUri = () => `${appUrl()}/api/v1/oauth/google/callback`;

export function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

// ───────────── signed, short-lived state cookie (CSRF protection + PKCE verifier) ─────────────

type StatePayload = { s: string; v: string; c: string; p: GoogleProduct[]; u: string; e: number };
const hmacKey = () => createHash("sha256").update(`oauth-state:${process.env.ENCRYPTION_KEY ?? ""}`).digest();
const b64 = (b: Buffer) => b.toString("base64url");

export function signState(p: StatePayload) {
  const body = b64(Buffer.from(JSON.stringify(p)));
  return `${body}.${b64(createHmac("sha256", hmacKey()).update(body).digest())}`;
}

export function readState(cookie: string | undefined): StatePayload | null {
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

/** Build the Google consent URL and the signed state cookie value. */
export function buildAuthRequest(userId: string, companyId: string, products: GoogleProduct[]) {
  if (!googleConfigured()) throw badRequest("Google OAuth isn't configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see docs/INTEGRATIONS.md).");
  if (!products.length) throw badRequest("Choose at least one Google product to connect");
  const state = b64(randomBytes(24));
  const verifier = b64(randomBytes(48));
  const challenge = b64(createHash("sha256").update(verifier).digest());
  const scopes = ["openid", "email", ...products.map((p) => GOOGLE_PRODUCTS[p].scope)];
  const qs = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    prompt: "consent", // always returns a refresh token
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return { url: `${G.auth}?${qs}`, cookie: signState({ s: state, v: verifier, c: companyId, p: products, u: userId, e: Date.now() + 10 * 60_000 }) };
}

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; error?: string; error_description?: string };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetchWithRetry("Google OAuth", G.token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", ...params }),
  }, { retries: 2, timeoutMs: 20_000 });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || json.error) throw new ProviderError("Google OAuth", res.status, json.error_description ?? json.error ?? `HTTP ${res.status}`);
  return json;
}

async function setCred(integrationId: string, key: string, value: string, hint?: string) {
  await db.apiCredential.upsert({
    where: { integrationId_key: { integrationId, key } },
    create: { integrationId, key, encrypted: encrypt(value), hint: hint ?? null },
    update: { encrypted: encrypt(value), hint: hint ?? null },
  });
}

/** OAuth callback: verify state, exchange the code (PKCE), store encrypted tokens on each granted product's connection. */
export async function completeAuth(opts: { code: string; state: string; cookie: string | undefined; userId: string }) {
  const st = readState(opts.cookie);
  if (!st || st.s !== opts.state) throw new ApiError(400, "This sign-in link has expired or was already used. Please start the connection again.");
  if (st.u !== opts.userId) throw forbidden("The Google connection was started by a different user");
  const user = await db.user.findUnique({ where: { id: opts.userId }, select: { role: true } });
  if (user?.role !== "SUPER_ADMIN") throw forbidden();
  const company = await db.company.findFirst({ where: { id: st.c, archivedAt: null }, select: { id: true } });
  if (!company) throw badRequest("Company not found");

  const tok = await tokenRequest({ grant_type: "authorization_code", code: opts.code, redirect_uri: redirectUri(), code_verifier: st.v });
  const granted = new Set((tok.scope ?? "").split(/\s+/));
  let email: string | null = null;
  try {
    const ui = await fetchWithRetry("Google", G.userinfo, { headers: { Authorization: `Bearer ${tok.access_token}` } }, { retries: 1 });
    email = ((await ui.json()) as { email?: string }).email ?? null;
  } catch {
    /* optional */
  }

  const connected: GoogleProduct[] = [];
  const missing: GoogleProduct[] = [];
  for (const p of st.p) {
    const def = GOOGLE_PRODUCTS[p];
    if (tok.scope && !granted.has(def.scope)) {
      missing.push(p);
      continue;
    }
    let integ = await db.integration.findFirst({ where: { provider: def.provider, companyId: st.c } });
    integ ??= await db.integration.create({ data: { provider: def.provider, companyId: st.c, label: def.label } });
    const hasOldRefresh = await db.apiCredential.findUnique({ where: { integrationId_key: { integrationId: integ.id, key: "refreshToken" } } });
    if (!tok.refresh_token && !hasOldRefresh) throw badRequest(`Google did not return a refresh token. Remove ${(await getBranding()).appName}'s access at myaccount.google.com/permissions and connect again.`);
    if (tok.refresh_token) await setCred(integ.id, "refreshToken", tok.refresh_token, "••••" + tok.refresh_token.slice(-4));
    await setCred(integ.id, "accessToken", tok.access_token);
    await db.integration.update({
      where: { id: integ.id },
      data: { status: "CONNECTED", externalAccount: email, scopes: [...granted].filter(Boolean), tokenExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000), lastError: null },
    });
    connected.push(p);
  }
  await audit({ userId: opts.userId, action: "integration.google_connect", entityType: "Integration", companyId: st.c, summary: `Connected Google (${email ?? "account"}): ${connected.map((p) => GOOGLE_PRODUCTS[p].label).join(", ") || "nothing granted"}` });
  return { companyId: st.c, connected, missing, email };
}

// ───────────── access tokens with automatic refresh ─────────────

const inflight = new Map<string, Promise<string>>();

export async function getAccessToken(integrationId: string, force = false): Promise<string> {
  const integ = await db.integration.findUnique({ where: { id: integrationId }, include: { credentials: true } });
  if (!integ) throw badRequest("Google connection not found");
  const cred = (k: string) => integ.credentials.find((c) => c.key === k);
  const access = cred("accessToken");
  if (!force && access && integ.tokenExpiresAt && integ.tokenExpiresAt.getTime() > Date.now() + 60_000) return decrypt(access.encrypted);
  const refresh = cred("refreshToken");
  if (!refresh) {
    await db.integration.update({ where: { id: integrationId }, data: { status: "EXPIRED", lastError: "No refresh token — reconnect required" } });
    throw new ProviderError("Google", 401, "Google connection needs to be reconnected (no refresh token).");
  }
  if (!inflight.has(integrationId)) {
    inflight.set(
      integrationId,
      (async () => {
        try {
          const tok = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(refresh.encrypted) });
          await setCred(integrationId, "accessToken", tok.access_token);
          if (tok.refresh_token) await setCred(integrationId, "refreshToken", tok.refresh_token, "••••" + tok.refresh_token.slice(-4));
          await db.integration.update({ where: { id: integrationId }, data: { status: "CONNECTED", tokenExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000), lastError: null } });
          return tok.access_token;
        } catch (e) {
          const revoked = e instanceof ProviderError && /invalid_grant|revoked|expired/i.test(e.message);
          await db.integration.update({ where: { id: integrationId }, data: { status: revoked ? "EXPIRED" : "ERROR", lastError: (e as Error).message.slice(0, 500) } });
          if (revoked) await notifyAdmins(integ.companyId, `Google connection expired: ${integ.label ?? integ.provider}`, "Access was revoked or expired. A Super Admin needs to reconnect it in Settings → Integrations → Google.");
          throw e;
        } finally {
          inflight.delete(integrationId);
        }
      })(),
    );
  }
  return inflight.get(integrationId)!;
}

async function notifyAdmins(companyId: string | null, title: string, body: string) {
  const admins = await db.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select: { id: true } });
  if (admins.length) await db.notification.createMany({ data: admins.map((a) => ({ userId: a.id, companyId, type: "SYSTEM" as const, title, body, link: `/settings/integrations/google${companyId ? `?companyId=${companyId}` : ""}` })) });
}

/** Authenticated JSON call to a Google API (refreshes once on 401). Errors carry Google's message. */
export async function googleFetch<T = unknown>(integrationId: string, url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const call = async (token: string) =>
    fetchWithRetry("Google", url, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  let res = await call(await getAccessToken(integrationId));
  if (res.status === 401) res = await call(await getAccessToken(integrationId, true));
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string; details?: { errors?: { message?: string }[] }[] } } & T;
  if (!res.ok) {
    // Google Ads puts the useful text in error.details[].errors[].message
    const detail = json?.error?.details?.[0]?.errors?.[0]?.message;
    const msg = detail ? `${json?.error?.message ?? ""} ${detail}`.trim() : (json?.error?.message ?? `HTTP ${res.status}`);
    if (res.status === 403) await db.integration.update({ where: { id: integrationId }, data: { lastError: msg.slice(0, 500) } });
    throw new ProviderError("Google", res.status, `Google: ${msg}`);
  }
  return json as T;
}

const GOOGLE_PROVIDERS = Object.values(GOOGLE_PRODUCTS).map((p) => p.provider) as string[];

export async function disconnectGoogle(userId: string, integrationId: string) {
  const integ = await db.integration.findUnique({ where: { id: integrationId }, include: { credentials: true } });
  // Only company-scoped Google connections can be disconnected here (never AI/SMTP/other integrations).
  if (!integ || !integ.companyId || !GOOGLE_PROVIDERS.includes(integ.provider)) throw notFound("Google connection");
  const refresh = integ.credentials.find((c) => c.key === "refreshToken");
  if (refresh) {
    // One Google consent covers every product (and Google revokes the whole grant), so only revoke when no other
    // connection still uses the same token — otherwise disconnecting GA4 would silently break Search Console.
    const token = decrypt(refresh.encrypted);
    const others = await db.apiCredential.findMany({ where: { key: "refreshToken", integrationId: { not: integrationId }, integration: { provider: { in: GOOGLE_PROVIDERS } } }, select: { encrypted: true } });
    const shared = others.some((o) => {
      try {
        return decrypt(o.encrypted) === token;
      } catch {
        return false;
      }
    });
    if (!shared) {
      await fetch(G.revoke, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) }).catch(() => {});
    }
  }
  await db.$transaction([
    db.analyticsAccount.updateMany({ where: { integrationId }, data: { integrationId: null, isActive: false } }),
    db.searchConsoleAccount.updateMany({ where: { integrationId }, data: { integrationId: null, isActive: false } }),
    db.businessProfile.updateMany({ where: { integrationId }, data: { integrationId: null, isActive: false } }),
    db.adAccount.updateMany({ where: { integrationId }, data: { integrationId: null, isActive: false } }),
    db.integration.delete({ where: { id: integrationId } }),
  ]);
  await audit({ userId, action: "integration.google_disconnect", entityType: "Integration", entityId: integrationId, companyId: integ.companyId, summary: `Disconnected ${integ.label ?? integ.provider} (${integ.externalAccount ?? "Google"}); historical data kept` });
}
