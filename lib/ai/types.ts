import { ProviderError } from "@/lib/integrations/http";

export type GenerateRequest = { system: string; prompt: string; maxTokens?: number };
export type GenerateResult = { text: string; model: string; usage: Record<string, number | string | null>; truncated: boolean };
export type Citation = { url: string; title: string | null };
/** An answer engine's reply to a question, with the sources it cited. */
export type SearchAnswer = { text: string; citations: Citation[]; model: string; answered: boolean };

/** Shown to the user as a 502 (or 429) with this message — keep credentials out of it. */
export class AiProviderError extends ProviderError {}

export const uniqueCitations = (list: Citation[]) => {
  const seen = new Set<string>();
  return list.filter((c) => {
    if (!c.url || !/^https?:\/\//i.test(c.url) || seen.has(c.url)) return false;
    seen.add(c.url);
    return true;
  });
};
