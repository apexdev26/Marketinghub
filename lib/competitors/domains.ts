// Domain normalisation shared by the competitor tools (pure — unit-tested).

const HOST = /^(?=.{1,253}$)(?!-)([a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/;

/**
 * "https://www.Example.co.uk/path?x" → "example.co.uk". Throws on anything that isn't a public host name
 * (IP literals, single-label names). With ALLOW_PRIVATE_FETCH=true (local testing only) "localhost:port" is accepted.
 */
export function normalizeDomain(input: string): string {
  let s = input.trim().toLowerCase();
  if (!s) throw new Error("Enter a domain, e.g. competitor.com");
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `https://${s}`;
  let host: string;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    host = u.host;
  } catch {
    throw new Error(`"${input}" isn't a valid domain`);
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (process.env.ALLOW_PRIVATE_FETCH === "true" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return host;
  if (host.includes(":")) throw new Error("Enter the domain without a port");
  if (!HOST.test(host)) throw new Error(`"${input}" isn't a valid public domain`);
  return host;
}

/** Target for the backlink checker: a whole domain, or one exact URL. */
export function backlinkTarget(input: string): { target: string; type: "domain" | "url" } {
  const s = input.trim();
  const looksUrl = /^https?:\/\//i.test(s) && (() => {
    try {
      const u = new URL(s);
      return u.pathname.length > 1 || !!u.search;
    } catch {
      return false;
    }
  })();
  if (looksUrl) {
    const u = new URL(s);
    normalizeDomain(u.host); // validates the host
    u.hash = "";
    return { target: u.toString(), type: "url" };
  }
  return { target: normalizeDomain(s), type: "domain" };
}

/** Same site, ignoring "www." and subdomains of `domain`. */
export const sameDomain = (host: string, domain: string) => {
  const h = host.toLowerCase().replace(/^www\./, "");
  return h === domain || h.endsWith(`.${domain}`);
};

/** Domain of a URL or bare host (lenient; for display/grouping). */
export function hostOf(urlOrHost: string) {
  try {
    return new URL(/^https?:\/\//i.test(urlOrHost) ? urlOrHost : `https://${urlOrHost}`).host.replace(/^www\./, "").toLowerCase();
  } catch {
    return urlOrHost.toLowerCase();
  }
}

const STOP = new Set(
  "a an and are as at be by for from has have how i in is it its of on or our that the this to was we what when where which who why will with you your vs best top new near me about more get can do does all any".split(" "),
);

/** Most frequent words/phrases in a set of texts (messaging & content themes). Brand words are excluded. */
export function topTerms(texts: string[], exclude: string[] = [], n = 20) {
  const ex = new Set(exclude.flatMap((e) => e.toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean));
  const uni = new Map<string, number>();
  const bi = new Map<string, number>();
  for (const t of texts) {
    const words = (t ?? "").toLowerCase().replace(/https?:\/\/\S+/g, " ").split(/[^a-z0-9£$€%]+/).filter((w) => w.length > 2 && !STOP.has(w) && !ex.has(w) && !/^\d+$/.test(w));
    const seenU = new Set<string>();
    const seenB = new Set<string>();
    words.forEach((w, i) => {
      if (!seenU.has(w)) uni.set(w, (uni.get(w) ?? 0) + 1), seenU.add(w);
      const b = i < words.length - 1 ? `${w} ${words[i + 1]}` : null;
      if (b && !seenB.has(b)) bi.set(b, (bi.get(b) ?? 0) + 1), seenB.add(b);
    });
  }
  // Phrases that appear in at least two texts first, then single words — counts are "texts containing it".
  const phrases = [...bi].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, Math.ceil(n / 2));
  const words = [...uni].sort((a, b) => b[1] - a[1]).slice(0, n);
  return [...phrases, ...words].slice(0, n).map(([term, count]) => ({ term, count }));
}
