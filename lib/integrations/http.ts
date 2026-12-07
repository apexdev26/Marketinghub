// Shared HTTP helper for official provider APIs: timeout, retries with exponential backoff on 429/5xx,
// honours Retry-After. Never logs credentials.

export class ProviderError extends Error {
  constructor(
    public provider: string,
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function fetchWithRetry(provider: string, url: string, init: RequestInit = {}, opts: { retries?: number; timeoutMs?: number } = {}) {
  const { retries = 3, timeoutMs = 60_000 } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new ProviderError(provider, res.status, `${provider} returned HTTP ${res.status}`);
        if (attempt < retries) {
          const ra = Number(res.headers.get("retry-after"));
          await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt + Math.random() * 250));
          continue;
        }
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${provider} request failed`);
}
