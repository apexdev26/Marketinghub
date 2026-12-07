import "server-only";
import type { AeoPlatform, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, assertManages, getScope } from "@/lib/auth/scope";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";
import { ownDomains } from "@/lib/competitors/competitors";
import { hostOf } from "@/lib/competitors/domains";
import { searchQueries } from "@/lib/ai/context";
import { detect, excerpt, type Entity } from "./detect";
import { askEngine, engineReady, ENGINES, PLATFORMS } from "./engines";

const MAX_PROMPTS = 300;
const clean = (q: string) => q.replace(/\s+/g, " ").trim().slice(0, 500);

export async function createPrompts(user: SessionUser, companyId: string, prompts: string[], opts: { topic?: string | null; platforms?: AeoPlatform[]; origin?: string; websiteId?: string | null; location?: string | null } = {}) {
  const scope = await getScope(user);
  assertCompany(scope, companyId);
  // Weekly checks are billed per engine — questions added by members wait (paused) until a manager starts tracking.
  const isActive = scope.role !== "MEMBER";
  if (opts.websiteId && !(await db.website.findFirst({ where: { id: opts.websiteId, companyId } }))) throw badRequest("Website does not belong to this company");
  const list = [...new Set(prompts.map(clean).filter((q) => q.length >= 5))];
  if (!list.length) throw badRequest("Enter at least one question (5+ characters)");
  const existing = await db.aeoPrompt.count({ where: { companyId } });
  if (existing + list.length > MAX_PROMPTS) throw badRequest(`A company can track up to ${MAX_PROMPTS} questions`);
  let created = 0;
  for (const prompt of list) {
    const r = await db.aeoPrompt.createMany({ data: [{ companyId, prompt, topic: opts.topic?.trim() || null, platforms: opts.platforms ?? [], origin: opts.origin ?? "manual", websiteId: opts.websiteId ?? null, location: opts.location ?? null, createdById: user.id, isActive }], skipDuplicates: true });
    created += r.count;
  }
  await audit({ userId: user.id, action: "aeo.prompts_add", entityType: "AeoPrompt", companyId, summary: `Added ${created} AEO question(s)` });
  return { created, skipped: list.length - created, paused: !isActive };
}

async function loadPrompt(user: SessionUser, id: string) {
  const p = await db.aeoPrompt.findUnique({ where: { id }, include: { company: { select: { archivedAt: true } } } });
  if (!p || p.company.archivedAt) throw notFound("Question");
  const scope = await getScope(user);
  assertCompany(scope, p.companyId);
  return { p, scope };
}

export async function updatePrompt(user: SessionUser, id: string, input: { prompt?: string; topic?: string | null; platforms?: AeoPlatform[]; isActive?: boolean; notes?: string | null; location?: string | null }) {
  const { p, scope } = await loadPrompt(user, id);
  if (scope.role === "MEMBER" && p.createdById !== user.id) throw forbidden("Only a manager or whoever added it can change this question");
  const data: Prisma.AeoPromptUpdateInput = {};
  if (input.prompt !== undefined) data.prompt = clean(input.prompt);
  if (input.topic !== undefined) data.topic = input.topic?.trim() || null;
  if (input.platforms !== undefined) data.platforms = input.platforms;
  if (input.isActive !== undefined) {
    if (input.isActive && scope.role === "MEMBER") throw forbidden("A manager starts weekly tracking (it's billed per answer engine)");
    data.isActive = input.isActive;
  }
  if (input.notes !== undefined) data.notes = input.notes;
  if (input.location !== undefined) data.location = input.location?.trim() || null;
  await db.aeoPrompt.update({ where: { id }, data });
  return { ok: true };
}

export async function deletePrompt(user: SessionUser, id: string) {
  const { p, scope } = await loadPrompt(user, id);
  if (scope.role === "MEMBER" && p.createdById !== user.id) throw forbidden("Only a manager or whoever added it can delete this question");
  await db.aeoPrompt.delete({ where: { id } });
  await audit({ userId: user.id, action: "aeo.prompt_delete", entityType: "AeoPrompt", entityId: id, companyId: p.companyId, summary: `Deleted AEO question "${p.prompt.slice(0, 80)}"` });
  return { ok: true };
}

/** What to look for in answers: the company's names/domains and each active competitor's. */
export async function brandEntities(companyId: string) {
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, brandTerms: true } });
  const domains = (await ownDomains(companyId)).map((o) => o.domain);
  const comps = await db.competitor.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, domain: true, brandTerms: true } });
  return { brand: { names: [c.name, ...c.brandTerms], domains }, competitors: comps.map<Entity>((x) => ({ id: x.id, names: [x.name, ...x.brandTerms], domains: [x.domain] })) };
}

async function storeResult(promptId: string, platform: AeoPlatform, a: { text: string; citations: { url: string; title: string | null }[]; answered: boolean; provider: string; model: string | null }, ents: Awaited<ReturnType<typeof brandEntities>>, extra: { source: "API" | "MANUAL"; recordedById?: string | null; checkedAt?: Date }) {
  const d = detect(a.text, a.citations.map((c) => c.url), ents.brand, ents.competitors);
  const r = await db.aeoResult.create({
    data: {
      promptId,
      platform,
      answered: a.answered,
      ...d,
      citationUrls: a.citations.map((c) => c.url).slice(0, 50),
      answer: a.text.slice(0, 20_000) || null,
      answerExcerpt: excerpt(a.text, d.brandFirstAt),
      citations: a.citations.slice(0, 50),
      provider: a.provider,
      model: a.model,
      source: extra.source,
      recordedById: extra.recordedById ?? null,
      ...(extra.checkedAt ? { checkedAt: extra.checkedAt } : {}),
    },
  });
  return r;
}

/** Ask the selected (or all configured) engines now. Each engine call is billed by its provider → managers only. */
export async function runChecks(user: SessionUser | null, promptId: string, only?: AeoPlatform[]) {
  const p = await db.aeoPrompt.findUnique({ where: { id: promptId } });
  if (!p) throw notFound("Question");
  if (user) assertManages(await getScope(user), p.companyId);
  const wanted = (only?.length ? only : p.platforms.length ? p.platforms : PLATFORMS).filter((x) => ENGINES[x].via !== "manual");
  const ready: AeoPlatform[] = [];
  for (const x of wanted) if (await engineReady(x)) ready.push(x);
  if (!ready.length) throw badRequest("None of the selected answer engines is configured. Add API keys in Settings → Integrations, or record results manually.");
  const ents = await brandEntities(p.companyId);
  const out: { platform: AeoPlatform; mentioned?: boolean; cited?: boolean; answered?: boolean; error?: string }[] = [];
  for (const platform of ready) {
    try {
      const a = await askEngine(platform, p.prompt, p.location);
      const r = await storeResult(p.id, platform, a, ents, { source: "API", recordedById: user?.id ?? null });
      out.push({ platform, mentioned: r.brandMentioned, cited: r.cited, answered: r.answered });
    } catch (e) {
      // Errors are recorded but excluded from visibility stats (never counted as "not mentioned").
      await db.aeoResult.create({ data: { promptId: p.id, platform, answered: false, brandMentioned: false, cited: false, citationUrls: [], citedDomains: [], competitorsMentioned: [], competitorsCited: [], error: (e as Error).message.slice(0, 500), source: "API", provider: ENGINES[platform].note } });
      out.push({ platform, error: (e as Error).message.slice(0, 300) });
    }
  }
  await db.aeoPrompt.update({ where: { id: p.id }, data: { lastCheckedAt: new Date() } });
  if (user) await audit({ userId: user.id, action: "aeo.check", entityType: "AeoPrompt", entityId: p.id, companyId: p.companyId, summary: `Checked "${p.prompt.slice(0, 60)}" on ${ready.length} engine(s)` });
  return { results: out };
}

/** A result seen in an engine's own app (e.g. Copilot), pasted by a team member — labelled Manual entry. */
export async function addManualResult(user: SessionUser, promptId: string, input: { platform: AeoPlatform; answer?: string | null; citationUrls?: string[]; checkedAt?: Date | null; brandMentioned?: boolean | null; cited?: boolean | null }) {
  const { p } = await loadPrompt(user, promptId);
  if (input.checkedAt && input.checkedAt.getTime() > Date.now() + 60_000) throw badRequest("The date can't be in the future");
  const urls = (input.citationUrls ?? []).filter((u) => /^https?:\/\//i.test(u)).slice(0, 50);
  const ents = await brandEntities(p.companyId);
  const text = input.answer?.trim() ?? "";
  if (!text && input.brandMentioned == null) throw badRequest("Paste the answer, or tick whether the brand was mentioned");
  const r = await storeResult(p.id, input.platform, { text, citations: urls.map((url) => ({ url, title: null })), answered: true, provider: "Manual entry", model: null }, ents, { source: "MANUAL", recordedById: user.id, checkedAt: input.checkedAt ?? undefined });
  // Without the answer text, the reporter's own observation is used (still labelled manual).
  if (!text) await db.aeoResult.update({ where: { id: r.id }, data: { brandMentioned: !!input.brandMentioned, brandMentions: input.brandMentioned ? 1 : 0, cited: input.cited ?? r.cited } });
  await audit({ userId: user.id, action: "aeo.result_manual", entityType: "AeoResult", entityId: r.id, companyId: p.companyId, summary: `Recorded a ${ENGINES[input.platform].label} result manually` });
  return { id: r.id };
}

/** Question research from real data: Search Console question queries not yet tracked. */
export async function questionIdeas(user: SessionUser, companyId: string) {
  assertCompany(await getScope(user), companyId);
  const [q, tracked] = await Promise.all([searchQueries(companyId, 60), db.aeoPrompt.findMany({ where: { companyId }, select: { prompt: true } })]);
  const have = new Set(tracked.map((t) => t.prompt.toLowerCase()));
  return { period: q?.period ?? null, connected: !!q, questions: (q?.questions ?? []).filter((x) => !have.has(x.query.toLowerCase())) };
}

/** Weekly tracking of active questions on every configured engine; notifies the manager when visibility flips. */
export async function aeoTrackingJob(maxPrompts = 25) {
  const days = Number(process.env.AEO_CHECK_DAYS ?? 7);
  const due = await db.aeoPrompt.findMany({ where: { isActive: true, company: { archivedAt: null }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(Date.now() - days * 864e5) } }] }, include: { company: { select: { managerId: true, name: true } } }, take: maxPrompts, orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } } });
  let checked = 0;
  let changes = 0;
  for (const p of due) {
    const before = await db.aeoResult.findMany({ where: { promptId: p.id, error: null }, orderBy: { checkedAt: "desc" }, take: 20, select: { platform: true, brandMentioned: true, answered: true } });
    try {
      const r = await runChecks(null, p.id);
      checked++;
      const flips = r.results.filter((x) => {
        const b = before.find((y) => y.platform === x.platform);
        return x.mentioned != null && x.answered && b?.answered && b.brandMentioned !== x.mentioned;
      });
      if (flips.length && p.company.managerId) {
        changes += flips.length;
        await db.notification.create({ data: { userId: p.company.managerId, companyId: p.companyId, type: "AEO_CHANGE", title: `AI visibility changed for "${p.prompt.slice(0, 60)}"`, body: flips.map((f) => `${ENGINES[f.platform].label}: ${f.mentioned ? "now mentions" : "no longer mentions"} ${p.company.name}`).join(" · "), link: `/aeo/${p.id}` } });
      }
    } catch {
      // Nothing configured for this question's engines: mark it as looked at so it doesn't block the queue.
      await db.aeoPrompt.update({ where: { id: p.id }, data: { lastCheckedAt: new Date() } });
    }
  }
  return { due: due.length, checked, changes };
}

export const domainOfUrl = hostOf;
