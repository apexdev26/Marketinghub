// Keyword gap classification (pure — unit-tested).

export type RankedKw = { keyword: string; position: number; url?: string | null; searchVolume?: number | null; cpc?: number | null; difficulty?: number | null; etv?: number | null; intent?: string | null };

export type GapType = "missing" | "weak" | "strong" | "shared" | "unique";
export const GAP_TYPES: { key: GapType; label: string; help: string }[] = [
  { key: "missing", label: "Missing", help: "Competitors rank, you don't rank at all" },
  { key: "weak", label: "Weak", help: "You rank, but below the best competitor" },
  { key: "strong", label: "Strong", help: "You outrank every competitor that ranks" },
  { key: "shared", label: "Shared", help: "You and at least one competitor rank, tied at best" },
  { key: "unique", label: "Unique", help: "Only you rank" },
];

export type GapRow = {
  keyword: string;
  type: GapType;
  you: number | null;
  youUrl: string | null;
  best: number | null; // best competitor position
  bestDomain: string | null;
  positions: Record<string, number | null>; // competitor domain → position
  searchVolume: number | null;
  cpc: number | null;
  difficulty: number | null;
  intent: string | null;
  opportunity: number; // sort key: volume weighted by how far behind you are
};

/**
 * Compare our ranked keywords with competitors'. Keyword metrics (volume/CPC/difficulty) come from whichever set has
 * them (they describe the keyword, not the domain). Positions > `maxPosition` count as not ranking.
 */
export function keywordGap(ours: RankedKw[], competitors: Record<string, RankedKw[]>, maxPosition = 100): GapRow[] {
  const norm = (k: string) => k.trim().toLowerCase();
  const mine = new Map(ours.filter((k) => k.position <= maxPosition).map((k) => [norm(k.keyword), k]));
  const theirs = Object.fromEntries(Object.entries(competitors).map(([d, list]) => [d, new Map(list.filter((k) => k.position <= maxPosition).map((k) => [norm(k.keyword), k]))]));
  const all = new Set<string>([...mine.keys(), ...Object.values(theirs).flatMap((m) => [...m.keys()])]);
  const rows: GapRow[] = [];
  for (const kw of all) {
    const me = mine.get(kw);
    const positions: Record<string, number | null> = {};
    let best: number | null = null;
    let bestDomain: string | null = null;
    let meta: RankedKw | undefined = me;
    for (const [d, m] of Object.entries(theirs)) {
      const r = m.get(kw);
      positions[d] = r?.position ?? null;
      if (r && (best == null || r.position < best)) (best = r.position), (bestDomain = d);
      meta = meta?.searchVolume != null ? meta : (r ?? meta);
    }
    const you = me?.position ?? null;
    const type: GapType = you == null ? "missing" : best == null ? "unique" : you < best ? "strong" : you === best ? "shared" : "weak";
    const vol = meta?.searchVolume ?? 0;
    const behind = you == null ? 100 - (best ?? 100) + 10 : best != null && you > best ? you - best : 0;
    rows.push({
      keyword: me?.keyword ?? meta?.keyword ?? kw,
      type,
      you,
      youUrl: me?.url ?? null,
      best,
      bestDomain,
      positions,
      searchVolume: meta?.searchVolume ?? null,
      cpc: meta?.cpc ?? null,
      difficulty: meta?.difficulty ?? null,
      intent: meta?.intent ?? null,
      opportunity: Math.round(vol * Math.min(behind, 100) / 100),
    });
  }
  return rows.sort((a, b) => b.opportunity - a.opportunity || (b.searchVolume ?? 0) - (a.searchVolume ?? 0) || a.keyword.localeCompare(b.keyword));
}

export const gapCounts = (rows: GapRow[]) => Object.fromEntries(GAP_TYPES.map((t) => [t.key, rows.filter((r) => r.type === t.key).length])) as Record<GapType, number>;
