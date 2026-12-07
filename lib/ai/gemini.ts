import "server-only";
import { fetchWithRetry } from "@/lib/integrations/http";
import type { AiConfig } from "./config";
import { AiProviderError, uniqueCitations, type GenerateRequest, type GenerateResult, type SearchAnswer } from "./types";

/** Gemini API generateContent (v1beta) over HTTPS; the key goes in the x-goog-api-key header, never the URL. */
type Resp = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string; groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
  error?: { message?: string };
  promptFeedback?: { blockReason?: string };
};

async function call(c: AiConfig, body: Record<string, unknown>): Promise<Resp> {
  const res = await fetchWithRetry("Gemini", `${c.base}/v1beta/models/${encodeURIComponent(c.model)}:generateContent`, { method: "POST", headers: { "x-goog-api-key": c.apiKey, "Content-Type": "application/json" }, body: JSON.stringify(body) }, { retries: 2, timeoutMs: 180_000 });
  const json = (await res.json().catch(() => ({}))) as Resp;
  if (!res.ok || json.error) throw new AiProviderError("Gemini", res.status, `Gemini: ${json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

const textOf = (r: Resp) => (r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();

export async function geminiGenerate(c: AiConfig, req: GenerateRequest): Promise<GenerateResult> {
  const r = await call(c, { systemInstruction: { parts: [{ text: req.system }] }, contents: [{ role: "user", parts: [{ text: req.prompt }] }], generationConfig: { maxOutputTokens: req.maxTokens ?? 16000 } });
  if (r.promptFeedback?.blockReason) throw new AiProviderError("Gemini", 422, `Gemini blocked the request (${r.promptFeedback.blockReason})`);
  return { text: textOf(r), model: r.modelVersion ?? c.model, truncated: r.candidates?.[0]?.finishReason === "MAX_TOKENS", usage: { input: r.usageMetadata?.promptTokenCount ?? null, output: r.usageMetadata?.candidatesTokenCount ?? null } };
}

/** Gemini grounded with Google Search — sources from groundingMetadata. */
export async function geminiSearchAnswer(c: AiConfig, question: string): Promise<SearchAnswer> {
  const r = await call(c, { contents: [{ role: "user", parts: [{ text: question }] }], tools: [{ google_search: {} }] });
  const chunks = r.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const text = textOf(r);
  // Grounding URIs are Google redirect links; the chunk title carries the source's domain — use it so citations
  // are attributed to the real site.
  const cite = (g: { uri?: string; title?: string }) => {
    const redirect = /(^|\.)vertexaisearch\.cloud\.google\.com$/i.test((() => { try { return new URL(g.uri!).hostname; } catch { return ""; } })());
    const domainTitle = g.title && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(g.title.trim()) ? g.title.trim().toLowerCase() : null;
    return { url: redirect && domainTitle ? `https://${domainTitle}/` : g.uri!, title: g.title ?? null };
  };
  return { text, citations: uniqueCitations(chunks.filter((g) => g.web?.uri).map((g) => cite(g.web!))), model: r.modelVersion ?? c.model, answered: !!text };
}
