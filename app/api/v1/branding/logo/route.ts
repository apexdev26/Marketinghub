import { NextResponse } from "next/server";
import { withApi, parseForm, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { badRequest, forbidden } from "@/lib/errors";
import { DEFAULT_LOGO, getBranding, saveBranding } from "@/lib/branding";
import { newKey, storage } from "@/lib/storage";
import { audit } from "@/lib/services/audit";

const MAX_BYTES = 2 * 1024 * 1024;

/** Recognise PNG / JPEG / WebP by their bytes (SVG is refused: it can carry scripts). */
function sniff(b: Buffer): string | null {
  if (b.length > 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** GET /branding/logo — public: the uploaded logo (or a redirect to the default one). */
export const GET = withApi(async (req) => {
  const b = await getBranding();
  if (!b.logoKey) return NextResponse.redirect(new URL(DEFAULT_LOGO, req.url));
  const data = await storage().get(b.logoKey);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": b.logoType ?? "image/png", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" } });
});

/** POST /branding/logo (multipart "file": PNG, JPEG or WebP, ≤ 2 MB) — Super Admin. */
export const POST = withApi(async (req) => {
  const user = await requireUser();
  if (user.role !== "SUPER_ADMIN") throw forbidden("Only Super Admins can change branding");
  await rateLimit(`logo:${user.id}`, 20, 60 * 60_000);
  const file = (await parseForm(req)).get("file");
  if (!(file instanceof File)) throw badRequest("Choose an image file");
  if (file.size > MAX_BYTES) throw badRequest("The logo must be 2 MB or smaller");
  const data = Buffer.from(await file.arrayBuffer());
  const type = sniff(data);
  if (!type) throw badRequest("Use a PNG, JPEG or WebP image");
  const key = newKey("branding", `logo.${type.split("/")[1]}`);
  await storage().put(key, data, type);
  const before = await getBranding();
  const next = await saveBranding({ logoKey: key, logoType: type, logoVersion: before.logoVersion + 1 }, user.id);
  if (before.logoKey) await storage().remove(before.logoKey);
  await audit({ userId: user.id, action: "settings.branding_logo", entityType: "AppSetting", entityId: "branding", summary: "Uploaded a new logo" });
  return { ok: true, logoVersion: next.logoVersion };
});

/** DELETE /branding/logo — back to the default logo (Super Admin). */
export const DELETE = withApi(async () => {
  const user = await requireUser();
  if (user.role !== "SUPER_ADMIN") throw forbidden("Only Super Admins can change branding");
  const before = await getBranding();
  if (before.logoKey) await storage().remove(before.logoKey);
  await saveBranding({ logoKey: null, logoType: null, logoVersion: before.logoVersion + 1 }, user.id);
  await audit({ userId: user.id, action: "settings.branding_logo", entityType: "AppSetting", entityId: "branding", summary: "Restored the default logo" });
  return { ok: true };
});
