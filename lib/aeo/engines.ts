import "server-only";
import type { AeoPlatform } from "@prisma/client";
import { aiConfig, AI_PROVIDERS, type AiProviderKey } from "@/lib/ai/config";
import { searchAnswer } from "@/lib/ai/generate";
import { uniqueCitations, type Citation } from "@/lib/ai/types";
import { dataForSeoReady, dfsPost } from "@/lib/integrations/dataforseo";

/**
 * How each answer engine is checked. Where the vendor offers an official API with web search / grounding we ask it
 * the question directly (the answer approximates — but is not identical to — what the consumer app shows; it is
 * labelled with provider and model). Google AI Overviews / AI Mode have no Google API: their live SERP results come
 * from DataForSEO. Microsoft Copilot has no public answer API: results are recorded manually.
 */
export const ENGINES: Record<AeoPlatform, { label: string; via: AiProviderKey | "dataforseo" | "manual"; note: string }> = {
  CHATGPT: { label: "ChatGPT", via: "openai", note: "OpenAI API with web search (approximates ChatGPT with search)" },
  GOOGLE_AI_OVERVIEWS: { label: "Google AI Overviews", via: "dataforseo", note: "Live Google results via DataForSEO (Overview shown only for some queries)" },
  GOOGLE_AI_MODE: { label: "Google AI Mode", via: "dataforseo", note: "Live AI Mode results via DataForSEO (not available in every country)" },
  PERPLEXITY: { label: "Perplexity", via: "perplexity", note: "Perplexity Sonar API" },
  CLAUDE: { label: "Claude", via: "anthropic", note: "Anthropic API with web search" },
  COPILOT: { label: "Microsoft Copilot", via: "manual", note: "No public answer API — record results manually" },
  GEMINI: { label: "Gemini", via: "gemini", note: "Gemini API grounded with Google Search" },
};
export const PLATFORMS = Object.keys(ENGINES) as AeoPlatform[];

export async function engineReady(p: AeoPlatform) {
  const via = ENGINES[p].via;
  if (via === "manual") return false;
  if (via === "dataforseo") return dataForSeoReady();
  return !!(await aiConfig(via));
}

export async function readyEngines() {
  const out: AeoPlatform[] = [];
  for (const p of PLATFORMS) if (await engineReady(p)) out.push(p);
  return out;
}

export type EngineAnswer = { text: string; citations: Citation[]; answered: boolean; provider: string; model: string | null };

type AiOverview = { type?: string; markdown?: string | null; text?: string | null; items?: { text?: string | null; markdown?: string | null; references?: { url?: string; title?: string; source?: string }[] | null; links?: { url?: string; title?: string }[] | null }[] | null; references?: { url?: string; title?: string }[] | null };

function overviewFrom(items: AiOverview[] | undefined) {
  const o = (items ?? []).find((i) => i.type === "ai_overview");
  if (!o) return null;
  const text = (o.markdown || (o.items ?? []).map((x) => x.markdown || x.text || "").join("\n") || o.text || "").trim();
  const refs = [...(o.references ?? []), ...(o.items ?? []).flatMap((x) => [...(x.references ?? []), ...(x.links ?? [])])];
  return { text, citations: uniqueCitations(refs.filter((r) => r.url).map((r) => ({ url: r.url!, title: r.title ?? null }))) };
}

const loc = (location?: string | null) => (location?.trim() ? { location_name: location.trim() } : { location_code: 2840 });

export async function askEngine(p: AeoPlatform, question: string, location?: string | null): Promise<EngineAnswer> {
  const via = ENGINES[p].via;
  if (via === "manual") throw new Error(`${ENGINES[p].label} can only be recorded manually`);
  if (via === "dataforseo") {
    const path = p === "GOOGLE_AI_MODE" ? "/serp/google/ai_mode/live/advanced" : "/serp/google/organic/live/advanced";
    const body = p === "GOOGLE_AI_MODE" ? { keyword: question, ...loc(location), language_code: "en" } : { keyword: question, ...loc(location), language_code: "en", depth: 10, load_async_ai_overview: true };
    const r = await dfsPost<{ items?: AiOverview[] }>(path, [body]);
    const o = overviewFrom(r.flatMap((x) => x.items ?? []));
    // No AI Overview for a query is a real, recorded outcome ("not shown"), not an error.
    return { text: o?.text ?? "", citations: o?.citations ?? [], answered: !!o?.text, provider: `DataForSEO (Google ${p === "GOOGLE_AI_MODE" ? "AI Mode" : "SERP"})`, model: null };
  }
  const a = await searchAnswer(via, question);
  if (!a) throw new Error(`${AI_PROVIDERS[via].name} isn't configured`);
  return { text: a.text, citations: a.citations, answered: a.answered, provider: `${AI_PROVIDERS[via].name} API`, model: a.model };
}
