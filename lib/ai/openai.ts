import "server-only";
import { fetchWithRetry } from "@/lib/integrations/http";
import type { AiConfig } from "./config";
import { AiProviderError, uniqueCitations, type Citation, type GenerateRequest, type GenerateResult, type SearchAnswer } from "./types";

/** OpenAI Responses API (POST /v1/responses) over HTTPS. */
type Resp = {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; annotations?: { type: string; url?: string; title?: string }[] }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string } | null;
};

async function call(c: AiConfig, body: Record<string, unknown>): Promise<Resp> {
  const res = await fetchWithRetry("OpenAI", `${c.base}/v1/responses`, { method: "POST", headers: { Authorization: `Bearer ${c.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: c.model, ...body }) }, { retries: 2, timeoutMs: 180_000 });
  const json = (await res.json().catch(() => ({}))) as Resp;
  if (!res.ok || json.error) throw new AiProviderError("OpenAI", res.status, `OpenAI: ${json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

const textOf = (r: Resp) => (r.output ?? []).filter((o) => o.type === "message").flatMap((o) => (o.content ?? []).filter((p) => p.type === "output_text").map((p) => p.text ?? "")).join("\n").trim();

export async function openaiGenerate(c: AiConfig, req: GenerateRequest): Promise<GenerateResult> {
  const r = await call(c, { instructions: req.system, input: req.prompt, max_output_tokens: req.maxTokens ?? 16000 });
  return { text: textOf(r), model: r.model ?? c.model, truncated: r.status === "incomplete", usage: { input: r.usage?.input_tokens ?? null, output: r.usage?.output_tokens ?? null } };
}

/** The model answering with its web_search tool — an API approximation of ChatGPT with search, not the consumer app. */
export async function openaiSearchAnswer(c: AiConfig, question: string): Promise<SearchAnswer> {
  const r = await call(c, { input: question, tools: [{ type: "web_search" }] });
  const citations: Citation[] = (r.output ?? []).flatMap((o) => (o.content ?? []).flatMap((p) => (p.annotations ?? []).filter((a) => a.type === "url_citation" && a.url).map((a) => ({ url: a.url!, title: a.title ?? null }))));
  const text = textOf(r);
  return { text, citations: uniqueCitations(citations), model: r.model ?? c.model, answered: !!text };
}
