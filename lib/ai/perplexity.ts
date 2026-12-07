import "server-only";
import { fetchWithRetry } from "@/lib/integrations/http";
import type { AiConfig } from "./config";
import { AiProviderError, uniqueCitations, type SearchAnswer } from "./types";

/** Perplexity Sonar (POST /v1/sonar) — answers with cited web sources. Used for AEO tracking only. */
type Resp = { model?: string; choices?: { message?: { content?: string } }[]; citations?: string[]; search_results?: { url?: string; title?: string }[]; error?: { message?: string } };

export async function perplexitySearchAnswer(c: AiConfig, question: string): Promise<SearchAnswer> {
  const res = await fetchWithRetry("Perplexity", `${c.base}/v1/sonar`, { method: "POST", headers: { Authorization: `Bearer ${c.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: c.model, messages: [{ role: "user", content: question }] }) }, { retries: 2, timeoutMs: 120_000 });
  const r = (await res.json().catch(() => ({}))) as Resp;
  if (!res.ok || r.error) throw new AiProviderError("Perplexity", res.status, `Perplexity: ${r.error?.message ?? `HTTP ${res.status}`}`);
  const text = r.choices?.[0]?.message?.content?.trim() ?? "";
  const titled = new Map((r.search_results ?? []).filter((s) => s.url).map((s) => [s.url!, s.title ?? null]));
  const urls = r.citations?.length ? r.citations : [...titled.keys()];
  return { text, citations: uniqueCitations(urls.map((url) => ({ url, title: titled.get(url) ?? null }))), model: r.model ?? c.model, answered: !!text };
}
