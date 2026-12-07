import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { AiConfig } from "./config";
import { AiProviderError, uniqueCitations, type Citation, type GenerateRequest, type GenerateResult, type SearchAnswer } from "./types";

/** Claude via the official Anthropic SDK. */
const client = (c: AiConfig) => new Anthropic({ apiKey: c.apiKey, baseURL: c.base, maxRetries: 2, timeout: 180_000 });

// Models that accept server-side refusal fallbacks and the effort control (current generation).
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
const EFFORT_MODELS = /^claude-(fable|mythos|opus|sonnet|haiku-5)/;

function options(c: AiConfig) {
  return {
    ...(EFFORT_MODELS.test(c.model) ? { output_config: { effort: "medium" as const } } : {}),
    // On a safety decline the API re-runs the request on a fallback model inside the same call.
    ...(FALLBACK_MODELS.test(c.model) ? { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const } : {}),
  };
}

function fail(e: unknown): never {
  if (e instanceof Anthropic.APIError) throw new AiProviderError("Anthropic", e.status ?? 502, `Anthropic: ${e.message}`);
  throw e;
}

export async function anthropicGenerate(c: AiConfig, req: GenerateRequest): Promise<GenerateResult> {
  try {
    const r = await client(c).beta.messages.create({
      model: c.model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      messages: [{ role: "user", content: req.prompt }],
      ...options(c),
    });
    if (r.stop_reason === "refusal") throw new AiProviderError("Anthropic", 422, "Claude declined this request");
    const text = r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
    return { text, model: r.model, truncated: r.stop_reason === "max_tokens", usage: { input: r.usage.input_tokens, output: r.usage.output_tokens } };
  } catch (e) {
    return fail(e);
  }
}

/** Claude answering a question with its web search tool — what a Claude user with search would see. */
export async function anthropicSearchAnswer(c: AiConfig, question: string): Promise<SearchAnswer> {
  try {
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
    let r: Anthropic.Beta.BetaMessage | null = null;
    // A long search turn can pause; send the partial turn back to let it finish (bounded).
    for (let i = 0; i < 3; i++) {
      r = await client(c).beta.messages.create({ model: c.model, max_tokens: 8000, messages, tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }], ...options(c) });
      if (r.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: r.content });
    }
    if (!r || r.stop_reason === "refusal") return { text: "", citations: [], model: c.model, answered: false };
    // A cut-off answer isn't a real answer: record it as a failed check (excluded from rates), never as "not mentioned".
    if (r.stop_reason === "pause_turn" || r.stop_reason === "max_tokens") throw new Error("Claude's answer didn't finish — the check will be retried next time");
    const citations: Citation[] = [];
    const parts: string[] = [];
    for (const b of r.content) {
      if (b.type !== "text") continue;
      parts.push(b.text);
      for (const ct of b.citations ?? []) if (ct.type === "web_search_result_location") citations.push({ url: ct.url, title: ct.title });
    }
    const text = parts.join("").trim();
    return { text, citations: uniqueCitations(citations), model: r.model, answered: !!text };
  } catch (e) {
    return fail(e);
  }
}
