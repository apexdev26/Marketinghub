import { z } from "zod";
import { withApi, parseBody, rateLimit, parseForm } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getScope, assertCompany } from "@/lib/auth/scope";
import { db } from "@/lib/db";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { optDate, optUrl } from "@/lib/validation";
import { resourceOr404 } from "@/lib/seo/api-helpers";
import { getRecord } from "@/lib/seo/records";
import { analyzePage, checkRanks, enrichKeywords, pageSpeedForPage, rankHistory, recordManualRank, setChecklist, suggestKeywords } from "@/lib/seo/actions";
import { verifyBacklink, verifyGuestPost } from "@/lib/seo/verify";
import { ALLOWED_MIME, MAX_UPLOAD_BYTES, newKey, storage } from "@/lib/storage";
import { audit } from "@/lib/services/audit";
import { SEARCH_INTENTS } from "@/lib/seo/defs";

/**
 * Record actions:   POST /api/v1/seo/:resource/:id/:action
 * Bulk actions:     POST /api/v1/seo/:resource/bulk/:action   (id = "bulk")
 */
type P = { resource: string; id: string; action: string };
const ids = z.object({ ids: z.array(z.string()).min(1).max(500) });

export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const def = resourceOr404(params.resource);
  const key = `${def.key}:${params.action}`;
  if (key === "keywords:rankings") return rankHistory(user, params.id);
  if (key === "keywords:suggest" && params.id === "bulk") {
    const sp = req.nextUrl.searchParams;
    const seed = sp.get("seed")?.trim();
    if (!seed || !sp.get("companyId")) throw badRequest("Enter a seed keyword and select a company");
    await rateLimit(`suggest:${user.id}`, 30, 60 * 60_000);
    return suggestKeywords(user, sp.get("companyId")!, seed.slice(0, 100), sp.get("location") ?? undefined);
  }
  if (key === "backlinks:screenshot") {
    const b = await getRecord(user, def, params.id);
    if (!b.screenshotKey) throw notFound("Screenshot");
    const data = await storage().get(b.screenshotKey);
    const mime = b.screenshotKey.endsWith(".png") ? "image/png" : b.screenshotKey.endsWith(".webp") ? "image/webp" : "image/jpeg";
    return new Response(new Uint8Array(data), { headers: { "Content-Type": mime, "Cache-Control": "private, max-age=300" } });
  }
  throw notFound("Action");
});

export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const def = resourceOr404(params.resource);
  const key = `${def.key}:${params.action}`;
  const bulk = params.id === "bulk";

  switch (key) {
    // ── On-page ──
    case "pages:analyze":
      await rateLimit(`analyze:${user.id}`, 60, 60 * 60_000);
      return analyzePage(user, params.id);
    case "pages:pagespeed": {
      await rateLimit(`psi:${user.id}`, 40, 60 * 60_000);
      const { strategy } = await parseBody(req, z.object({ strategy: z.enum(["mobile", "desktop"]).default("mobile") }));
      return pageSpeedForPage(user, params.id, strategy);
    }
    case "pages:checklist": {
      const { items } = await parseBody(req, z.object({ items: z.array(z.object({ key: z.string(), done: z.boolean().optional(), note: z.string().max(1000).nullable().optional() })).max(50) }));
      return setChecklist(user, params.id, items);
    }

    // ── Backlinks / guest posts ──
    case "backlinks:verify": {
      // Charged per link checked: ≤ 300 outbound page fetches per user per hour.
      if (!bulk) {
        await rateLimit(`verify:${user.id}`, 300, 60 * 60_000);
        await getRecord(user, def, params.id);
        return verifyBacklink(params.id, user.id);
      }
      const body = await parseBody(req, ids);
      const batch = body.ids.slice(0, 50);
      await rateLimit(`verify:${user.id}`, 300, 60 * 60_000, batch.length);
      const out = [];
      for (const id of batch) {
        await getRecord(user, def, id);
        out.push(await verifyBacklink(id, user.id));
      }
      return { checked: out.length, found: out.filter((o) => o?.check.found).length, results: out.map((o) => ({ id: o?.record.id, result: o?.check.result })) };
    }
    case "guest-posts:verify":
      await rateLimit(`verify:${user.id}`, 300, 60 * 60_000);
      await getRecord(user, def, params.id);
      return (await verifyGuestPost(params.id, user.id)) ?? badRequestReturn("Add the published article URL first");
    case "backlinks:screenshot": {
      const b = await getRecord(user, def, params.id);
      const scope = await getScope(user);
      if (scope.role === "MEMBER" && b.assigneeId && b.assigneeId !== user.id) throw forbidden();
      const file = (await parseForm(req)).get("file");
      if (!(file instanceof File)) throw badRequest("Choose an image");
      if (file.size > MAX_UPLOAD_BYTES || !/^image\/(png|jpe?g|webp)$/.test(file.type) || !ALLOWED_MIME.some((r) => r.test(file.type))) throw badRequest("Upload a PNG, JPG or WebP image up to 20 MB");
      const k = newKey(`backlinks/${b.id}`, file.name);
      await storage().put(k, Buffer.from(await file.arrayBuffer()), file.type);
      if (b.screenshotKey) await storage().remove(b.screenshotKey);
      await db.backlink.update({ where: { id: b.id }, data: { screenshotKey: k } });
      await audit({ userId: user.id, action: "backlink.screenshot", entityType: "backlink", entityId: b.id, companyId: b.companyId, summary: `Uploaded screenshot for ${b.refDomain}` });
      return { ok: true };
    }

    // ── Keywords ──
    case "keywords:rankings": {
      const body = await parseBody(req, z.object({ position: z.coerce.number().min(1).max(1000).nullable(), url: optUrl, date: optDate }));
      await recordManualRank(user, params.id, { position: body.position, url: body.url ?? null, date: body.date ?? null });
      return { ok: true };
    }
    // Paid provider calls are charged per keyword.
    case "keywords:enrich": {
      const list = (await parseBody(req, ids)).ids;
      await rateLimit(`enrich:${user.id}`, 2000, 60 * 60_000, list.length);
      return enrichKeywords(user, list);
    }
    case "keywords:check-ranks": {
      const list = (await parseBody(req, ids)).ids.slice(0, 100);
      await rateLimit(`ranks:${user.id}`, 200, 60 * 60_000, list.length);
      return checkRanks(user, list);
    }
    case "keywords:add-many": {
      // Add selected suggestions in one go (metrics came from the provider → source API)
      const body = await parseBody(
        req,
        z.object({
          companyId: z.string(),
          websiteId: z.string().nullable().optional(),
          location: z.string().max(100).default(""),
          keywords: z.array(z.object({ keyword: z.string().trim().min(1).max(300), searchVolume: z.number().nullable().optional(), cpc: z.number().nullable().optional(), difficulty: z.number().nullable().optional(), intent: z.string().nullable().optional() })).min(1).max(200),
        }),
      );
      const scope = await getScope(user);
      assertCompany(scope, body.companyId);
      if (body.websiteId && !(await db.website.findFirst({ where: { id: body.websiteId, companyId: body.companyId } }))) throw badRequest("Website does not belong to this company");
      // Same default as the form/import: the company's target country.
      if (!body.location) body.location = (await db.company.findUnique({ where: { id: body.companyId }, select: { targetCountry: true } }))?.targetCountry ?? "";
      let created = 0;
      for (const k of body.keywords) {
        const intent = SEARCH_INTENTS.find((i) => i.toLowerCase() === (k.intent ?? "").toLowerCase()) ?? null;
        const exists = await db.keyword.findFirst({ where: { companyId: body.companyId, websiteId: body.websiteId ?? null, keyword: k.keyword, location: body.location } });
        if (exists) continue;
        await db.keyword.create({
          data: { companyId: body.companyId, websiteId: body.websiteId ?? null, keyword: k.keyword, location: body.location, searchVolume: k.searchVolume ?? null, cpc: k.cpc ?? null, difficulty: k.difficulty == null ? null : Math.round(k.difficulty), intent, source: "API", metricsProvider: "DataForSEO", metricsUpdatedAt: new Date(), ...(scope.role === "MEMBER" ? { assigneeId: user.id } : {}) },
        });
        created++;
      }
      await audit({ userId: user.id, action: "keyword.import", entityType: "keyword", companyId: body.companyId, summary: `Added ${created} keyword suggestions` });
      return { created };
    }
  }
  throw notFound("Action");
});

function badRequestReturn(msg: string): never {
  throw badRequest(msg);
}
