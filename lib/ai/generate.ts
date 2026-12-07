import "server-only";
import { aiConfig, writerConfig, type AiConfig, type AiProviderKey } from "./config";
import { anthropicGenerate, anthropicSearchAnswer } from "./anthropic";
import { openaiGenerate, openaiSearchAnswer } from "./openai";
import { geminiGenerate, geminiSearchAnswer } from "./gemini";
import { perplexitySearchAnswer } from "./perplexity";
import type { GenerateRequest, GenerateResult, SearchAnswer } from "./types";

export async function generateWith(c: AiConfig, req: GenerateRequest): Promise<GenerateResult & { provider: AiProviderKey }> {
  const r = c.provider === "anthropic" ? await anthropicGenerate(c, req) : c.provider === "openai" ? await openaiGenerate(c, req) : c.provider === "gemini" ? await geminiGenerate(c, req) : null;
  if (!r) throw new Error(`${c.provider} can't write drafts`);
  return { ...r, provider: c.provider };
}

/** Write with the requested provider (or the first configured one). */
export async function generate(req: GenerateRequest, provider?: string | null) {
  return generateWith(await writerConfig(provider), req);
}

/** Ask an answer engine a question with its web search / grounding enabled. Returns null if the provider isn't configured. */
export async function searchAnswer(provider: AiProviderKey, question: string): Promise<(SearchAnswer & { provider: AiProviderKey }) | null> {
  const c = await aiConfig(provider);
  if (!c) return null;
  const r =
    provider === "anthropic" ? await anthropicSearchAnswer(c, question) : provider === "openai" ? await openaiSearchAnswer(c, question) : provider === "gemini" ? await geminiSearchAnswer(c, question) : await perplexitySearchAnswer(c, question);
  return { ...r, provider };
}
