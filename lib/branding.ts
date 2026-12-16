// Organisation branding, managed by Super Admins in Settings → Branding: product name, company, copyright and footer
// text, logo. Read everywhere the product names itself (UI, page titles, emails, PDF/Excel/Sheets exports, 2FA app,
// Slack alerts). No "server-only" so jobs can use it; the logo bytes live in file storage (lib/storage).
import { db } from "./db";

export type Branding = {
  appName: string;
  companyName: string;
  copyrightText: string;
  /** Footer line; "{year}" and "{company}" are replaced when shown. */
  footerText: string;
  /** Storage key of an uploaded logo, or null for the default logo. */
  logoKey: string | null;
  logoType: string | null;
  /** Changes on every logo upload — used to bust caches of /api/v1/branding/logo. */
  logoVersion: number;
};

export const DEFAULT_LOGO = "/brand/bright-koda-logo.jpg";
export const DEFAULT_BRANDING: Branding = {
  appName: "Koda MarketingHub",
  companyName: "Bright Koda",
  copyrightText: "Bright Koda is a brand of Swing Capital LLC.",
  footerText: "© {year} {company}. Bright Koda is a brand of Swing Capital LLC.",
  logoKey: null,
  logoType: null,
  logoVersion: 0,
};

const KEY = "branding";
let cache: { at: number; value: Branding } | null = null;

/** Current branding (defaults for anything not set). Cached for 30 s per server instance; updates clear it. */
export async function getBranding(): Promise<Branding> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value;
  let stored: Partial<Branding> = {};
  try {
    const row = await db.appSetting.findUnique({ where: { key: KEY } });
    stored = (row?.value ?? {}) as Partial<Branding>;
  } catch {
    // Database unavailable (e.g. while starting): fall back to the defaults rather than failing every page.
  }
  const value: Branding = { ...DEFAULT_BRANDING, ...Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== undefined && v !== "")) } as Branding;
  cache = { at: Date.now(), value };
  return value;
}

export async function saveBranding(patch: Partial<Branding>, userId: string) {
  const current = await getBranding();
  const next: Branding = { ...current, ...patch };
  await db.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: next, updatedById: userId }, update: { value: next, updatedById: userId } });
  cache = null;
  return next;
}

export const forgetBranding = () => {
  cache = null;
};

/** Footer line with {year} / {company} filled in. */
export const footerLine = (b: Branding, now = new Date()) => b.footerText.replace(/\{year\}/g, String(now.getFullYear())).replace(/\{company\}/g, b.companyName);

/** URL of the logo (uploaded one, or the default) — public, so it works on the sign-in page and in emails. */
export const logoUrl = (b: Branding) => (b.logoKey ? `/api/v1/branding/logo?v=${b.logoVersion}` : DEFAULT_LOGO);
