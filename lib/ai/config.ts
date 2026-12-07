import "server-only";
import { badRequest } from "@/lib/errors";
import { getCredentials } from "@/lib/services/integrations";

/**
 * AI providers. Credentials come from Settings → Integrations (encrypted) or the server environment — never the
 * browser. `AI_API_BASE_OVERRIDE` (TESTING ONLY) points every provider at the mock (`<base>/<provider>`).
 */
export const AI_PROVIDERS = {
  anthropic: { name: "Anthropic Claude", env: "ANTHROPIC_API_KEY", defaultModel: "claude-opus-5-5", base: "https://api.anthropic.com" },
  openai: { name: "OpenAI", env: "OPENAI_API_KEY", defaultModel: "gpt-6.2-astra", base: "https://api.openai.com" },
  gemini: { name: "Google Gemini", env: "GEMINI_API_KEY", defaultModel: "gemini-4-hydrogen", base: "https://generativelanguage.googleapis.com" },
  perplexity: { name: "Perplexity", env: "PERPLEXITY_API_KEY", defaultModel: "sonar", base: "https://api.perplexity.ai" },
} as const;
export type AiProviderKey = keyof typeof AI_PROVIDERS;
/** Providers that can write assistant drafts (Perplexity is used for AEO answer tracking only). */
export const WRITERS: AiProviderKey[] = ["anthropic", "openai", "gemini"];
export const isAiProvider = (k: string): k is AiProviderKey => Object.hasOwn(AI_PROVIDERS, k);

export type AiConfig = { provider: AiProviderKey; apiKey: string; model: string; base: string };

export async function aiConfig(provider: AiProviderKey): Promise<AiConfig | null> {
  const def = AI_PROVIDERS[provider];
  const c = await getCredentials(provider, null);
  const apiKey = c?.apiKey || process.env[def.env];
  if (!apiKey) return null;
  const override = process.env.AI_API_BASE_OVERRIDE?.replace(/\/$/, "");
  return { provider, apiKey, model: c?.model?.trim() || process.env[`${def.env.replace("_API_KEY", "")}_MODEL`] || def.defaultModel, base: override ? `${override}/${provider}` : def.base };
}

export async function readyProviders() {
  const out: { key: AiProviderKey; name: string; model: string }[] = [];
  for (const key of Object.keys(AI_PROVIDERS) as AiProviderKey[]) {
    const c = await aiConfig(key);
    if (c) out.push({ key, name: AI_PROVIDERS[key].name, model: c.model });
  }
  return out;
}

/** The requested writer, else the first configured one (Claude → OpenAI → Gemini). */
export async function writerConfig(requested?: string | null) {
  if (requested) {
    if (!isAiProvider(requested) || !WRITERS.includes(requested)) throw badRequest("Unknown AI provider");
    const c = await aiConfig(requested);
    if (!c) throw badRequest(`${AI_PROVIDERS[requested].name} isn't configured. A Super Admin can add its API key in Settings → Integrations.`);
    return c;
  }
  for (const k of WRITERS) {
    const c = await aiConfig(k);
    if (c) return c;
  }
  throw badRequest("No AI provider is configured. A Super Admin can add an OpenAI, Anthropic or Gemini API key in Settings → Integrations.");
}
