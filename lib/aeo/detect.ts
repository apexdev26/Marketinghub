// Brand / competitor mention and citation detection in an AI answer (pure — unit-tested).
// Exact, case-insensitive matching on what the engine returned: a measurement, not a model's opinion.

export type Entity = { id: string; names: string[]; domains: string[] };
export type Detection = {
  brandMentioned: boolean;
  brandMentions: number;
  brandFirstAt: number | null;
  cited: boolean;
  citedDomains: string[];
  competitorsMentioned: string[];
  competitorsCited: string[];
};

const LEGAL = /\s*,?\s+(ltd\.?|limited|llc|inc\.?|plc|gmbh|co\.?|corp\.?|group|pvt\.? ltd\.?|private limited)$/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Names to look for: as given, without legal suffixes, de-duplicated; very short names are ignored (too ambiguous). */
export function nameVariants(names: string[]) {
  const out = new Set<string>();
  for (const n of names) {
    const t = n.trim();
    if (!t) continue;
    out.add(t.toLowerCase());
    // "Acme Dental Ltd" → also "acme dental"; but "Plumbing Co" must not become the generic word "plumbing"
    // (single-word brands can be added as brand terms explicitly).
    const bare = t.replace(LEGAL, "").trim();
    if (bare && bare !== t && /\s/.test(bare)) out.add(bare.toLowerCase());
  }
  return [...out].filter((n) => n.length >= 3);
}

export const hostOfUrl = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function occurrences(text: string, needles: string[]) {
  let count = 0;
  let first: number | null = null;
  for (const n of needles) {
    // Word-ish boundaries that also work for names with spaces, dots or hyphens.
    // …and not followed by ".something" (acme.com must not match acme.com.au).
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}]|\\.[\\p{L}\\p{N}])`, "giu");
    for (const m of text.matchAll(re)) {
      count++;
      if (first == null || m.index! < first) first = m.index!;
    }
  }
  return { count, first };
}

export function detect(answer: string, citationUrls: string[], brand: { names: string[]; domains: string[] }, competitors: Entity[]): Detection {
  const text = answer ?? "";
  const hosts = citationUrls.map(hostOfUrl).filter(Boolean);
  const brandNeedles = [...nameVariants(brand.names), ...brand.domains.map((d) => d.toLowerCase())];
  const b = occurrences(text, brandNeedles);
  const citedDomains = [...new Set(hosts)];
  const mentions = (e: Entity) => occurrences(text, [...nameVariants(e.names), ...e.domains.map((d) => d.toLowerCase())]).count > 0;
  const cites = (domains: string[]) => hosts.some((h) => domains.some((d) => onDomain(h, d.toLowerCase())));
  return {
    brandMentioned: b.count > 0,
    brandMentions: b.count,
    brandFirstAt: b.first,
    cited: cites(brand.domains),
    citedDomains,
    competitorsMentioned: competitors.filter(mentions).map((c) => c.id),
    competitorsCited: competitors.filter((c) => cites(c.domains)).map((c) => c.id),
  };
}

/** A short excerpt around the first brand mention (or the start of the answer). */
export function excerpt(answer: string, at: number | null, len = 320) {
  if (!answer) return null;
  const start = at == null ? 0 : Math.max(0, at - 120);
  const s = answer.slice(start, start + len).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + s + (start + len < answer.length ? "…" : "");
}
