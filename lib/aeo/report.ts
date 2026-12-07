import "server-only";
import type { AeoPlatform } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { assertCompany, getScope } from "@/lib/auth/scope";
import { notFound } from "@/lib/errors";
import { ownDomains } from "@/lib/competitors/competitors";
import { ENGINES, PLATFORMS, readyEngines } from "./engines";

type Row = { promptId: string; platform: AeoPlatform; checkedAt: Date; answered: boolean; brandMentioned: boolean; cited: boolean; citedDomains: string[]; competitorsMentioned: string[]; competitorsCited: string[]; source: string };

const rate = (num: number, den: number) => (den ? num / den : null);
const weekKey = (d: Date) => {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); // Monday
  return x.toISOString().slice(0, 10);
};

/**
 * AI visibility from stored answers. "Current" uses each question's latest successful answer per engine; rates are
 * over answers actually given (an engine that showed no answer — e.g. no AI Overview — is counted separately).
 */
export async function aeoDashboard(user: SessionUser, companyId: string, opts: { days?: number; topic?: string } = {}) {
  assertCompany(await getScope(user), companyId);
  const since = new Date(Date.now() - (opts.days ?? 90) * 864e5);
  const prompts = await db.aeoPrompt.findMany({ where: { companyId, ...(opts.topic ? { topic: opts.topic } : {}) }, select: { id: true, prompt: true, topic: true, isActive: true, platforms: true, lastCheckedAt: true, origin: true }, orderBy: { createdAt: "desc" } });
  const results: Row[] = prompts.length
    ? await db.aeoResult.findMany({ where: { promptId: { in: prompts.map((p) => p.id) }, error: null, checkedAt: { gte: since } }, orderBy: { checkedAt: "desc" }, select: { promptId: true, platform: true, checkedAt: true, answered: true, brandMentioned: true, cited: true, citedDomains: true, competitorsMentioned: true, competitorsCited: true, source: true } })
    : [];
  const latest = new Map<string, Row>();
  for (const r of results) if (!latest.has(`${r.promptId}|${r.platform}`)) latest.set(`${r.promptId}|${r.platform}`, r);
  const cur = [...latest.values()];
  const answered = cur.filter((r) => r.answered);
  const comps = await db.competitor.findMany({ where: { companyId }, select: { id: true, name: true, domain: true } });
  const own = (await ownDomains(companyId)).map((o) => o.domain);

  const byPlatform = PLATFORMS.map((p) => {
    const rows = cur.filter((r) => r.platform === p);
    const ans = rows.filter((r) => r.answered);
    return { platform: p, label: ENGINES[p].label, via: ENGINES[p].via, questions: rows.length, answered: ans.length, mentionRate: rate(ans.filter((r) => r.brandMentioned).length, ans.length), citationRate: rate(ans.filter((r) => r.cited).length, ans.length), manual: rows.filter((r) => r.source === "MANUAL").length };
  });
  // Share of voice: in how many current answers each brand appears.
  const sov = [{ id: null as string | null, name: "You", mentions: answered.filter((r) => r.brandMentioned).length, citations: answered.filter((r) => r.cited).length }, ...comps.map((c) => ({ id: c.id as string | null, name: c.name, mentions: answered.filter((r) => r.competitorsMentioned.includes(c.id)).length, citations: answered.filter((r) => r.competitorsCited.includes(c.id)).length }))];
  const totalMentions = sov.reduce((a, s) => a + s.mentions, 0);
  // Weekly trend over all answers in the period.
  const weeks = new Map<string, { answered: number; mentioned: number; cited: number }>();
  for (const r of results) {
    if (!r.answered) continue;
    const w = weeks.get(weekKey(r.checkedAt)) ?? { answered: 0, mentioned: 0, cited: 0 };
    w.answered++;
    if (r.brandMentioned) w.mentioned++;
    if (r.cited) w.cited++;
    weeks.set(weekKey(r.checkedAt), w);
  }
  // Topic authority: visibility per topic.
  const topics = [...new Set(prompts.map((p) => p.topic ?? "(no topic)"))].map((t) => {
    const ids = new Set(prompts.filter((p) => (p.topic ?? "(no topic)") === t).map((p) => p.id));
    const rows = answered.filter((r) => ids.has(r.promptId));
    return { topic: t, questions: ids.size, answers: rows.length, mentionRate: rate(rows.filter((r) => r.brandMentioned).length, rows.length), citationRate: rate(rows.filter((r) => r.cited).length, rows.length) };
  });
  // Citation source analysis: which sites the engines cite, and whose they are.
  const domains = new Map<string, number>();
  for (const r of answered) for (const d of r.citedDomains) domains.set(d, (domains.get(d) ?? 0) + 1);
  const kind = (d: string) => (own.some((o) => d === o || d.endsWith(`.${o}`)) ? "you" : comps.find((c) => d === c.domain || d.endsWith(`.${c.domain}`))?.name ?? "other");
  const sources = [...domains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([domain, answers]) => ({ domain, answers, owner: kind(domain) }));

  return {
    engines: { ready: await readyEngines() },
    totals: { questions: prompts.length, active: prompts.filter((p) => p.isActive).length, answers: answered.length, notAnswered: cur.length - answered.length, mentionRate: rate(answered.filter((r) => r.brandMentioned).length, answered.length), citationRate: rate(answered.filter((r) => r.cited).length, answered.length) },
    byPlatform,
    shareOfVoice: sov.map((s) => ({ ...s, share: rate(s.mentions, totalMentions) })),
    trend: [...weeks.entries()].sort().map(([week, w]) => ({ week, mentionRate: rate(w.mentioned, w.answered), citationRate: rate(w.cited, w.answered), answers: w.answered })),
    topics,
    sources,
    prompts: prompts.map((p) => ({ ...p, latest: Object.fromEntries(PLATFORMS.map((pl) => [pl, latest.get(`${p.id}|${pl}`) ?? null])) })),
    competitors: comps,
  };
}

export async function promptDetail(user: SessionUser, id: string) {
  const p = await db.aeoPrompt.findUnique({ where: { id }, include: { company: { select: { id: true, name: true, archivedAt: true } }, results: { orderBy: { checkedAt: "desc" }, take: 100 } } });
  if (!p || p.company.archivedAt) throw notFound("Question");
  assertCompany(await getScope(user), p.companyId);
  const comps = await db.competitor.findMany({ where: { companyId: p.companyId }, select: { id: true, name: true } });
  return { prompt: p, competitors: comps };
}
