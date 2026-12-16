import { z } from "zod";
import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { forbidden } from "@/lib/errors";
import { DEFAULT_BRANDING, footerLine, getBranding, logoUrl, saveBranding } from "@/lib/branding";
import { audit } from "@/lib/services/audit";

/** GET /branding — public: product name, company, copyright, footer and logo URL (used by the sign-in page too). */
export const GET = withApi(async () => {
  const b = await getBranding();
  return { appName: b.appName, companyName: b.companyName, copyrightText: b.copyrightText, footerText: b.footerText, footer: footerLine(b), logoUrl: logoUrl(b), customLogo: !!b.logoKey };
});

const text = (max: number) => z.string().trim().min(1).max(max).refine((s) => !/[<>]/.test(s), "Can't contain < or >");

/** PATCH /branding {appName?, companyName?, copyrightText?, footerText?, reset?} — Super Admin. */
export const PATCH = withApi(async (req) => {
  const user = await requireUser();
  if (user.role !== "SUPER_ADMIN") throw forbidden("Only Super Admins can change branding");
  const b = await parseBody(req, z.object({ appName: text(60).optional(), companyName: text(80).optional(), copyrightText: text(300).optional(), footerText: text(300).optional(), reset: z.boolean().optional() }));
  const { reset, ...patch } = b;
  const before = await getBranding();
  const next = await saveBranding(reset ? { appName: DEFAULT_BRANDING.appName, companyName: DEFAULT_BRANDING.companyName, copyrightText: DEFAULT_BRANDING.copyrightText, footerText: DEFAULT_BRANDING.footerText } : patch, user.id);
  await audit({ userId: user.id, action: "settings.branding", entityType: "AppSetting", entityId: "branding", summary: reset ? "Reset branding texts to defaults" : "Updated branding", before: { appName: before.appName, companyName: before.companyName, copyrightText: before.copyrightText, footerText: before.footerText }, after: { appName: next.appName, companyName: next.companyName, copyrightText: next.copyrightText, footerText: next.footerText } });
  return { ok: true };
});
