"use client";

import { Badge, Table, Td, Th } from "@/components/ui";
import { BulkAction } from "./forms";

const n0 = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString());
const pos = (v: number | null | undefined) => (v == null ? <span className="text-slate-300">—</span> : <span className={v <= 3 ? "font-semibold text-emerald-700" : v <= 10 ? "font-medium text-emerald-600" : ""}>{v}</span>);
const TYPE_TONE = { missing: "red", weak: "amber", strong: "green", shared: "blue", unique: "violet" } as const;

export type GapRowView = { keyword: string; type: keyof typeof TYPE_TONE; you: number | null; youUrl: string | null; best: number | null; positions: Record<string, number | null>; searchVolume: number | null; cpc: number | null; difficulty: number | null; intent: string | null; tracked: boolean };

export function GapTable({ rows, competitors, companyId, websiteId, canTrack }: { rows: GapRowView[]; competitors: { domain: string; name: string }[]; companyId: string; websiteId: string | null; canTrack: boolean }) {
  const selectable = rows.filter((r) => !r.tracked).map((r) => r.keyword);
  return (
    <BulkAction items={selectable} url="/api/v1/competitor-research/track" body={{ companyId, websiteId }} field="keywords" label="Add to keyword tracking" ok={(r: { created: number }) => `${r.created} keyword(s) added to Keywords`}>
      {(sel, toggle, all) => (
        <Table>
          <thead>
            <tr>
              <Th className="w-8">{canTrack && <input type="checkbox" aria-label="Select all" checked={!!selectable.length && sel.size === selectable.length} onChange={all} />}</Th>
              <Th>Keyword</Th>
              <Th>Gap</Th>
              <Th className="text-right">You</Th>
              {competitors.map((c) => <Th key={c.domain} className="text-right" title={c.domain}>{c.name}</Th>)}
              <Th className="text-right">Volume</Th>
              <Th className="text-right">KD</Th>
              <Th className="text-right">CPC</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.keyword}>
                <Td>{canTrack && !r.tracked && <input type="checkbox" aria-label={`Select ${r.keyword}`} checked={sel.has(r.keyword)} onChange={() => toggle(r.keyword)} />}</Td>
                <Td className="max-w-[280px]">
                  <span className="block truncate font-medium" title={r.keyword}>{r.keyword}</span>
                  <span className="flex gap-1 text-[11px] text-muted">{r.intent && <span>{r.intent}</span>}{r.tracked && <Badge tone="indigo">tracked</Badge>}</span>
                </Td>
                <Td><Badge tone={TYPE_TONE[r.type]}>{r.type}</Badge></Td>
                <Td className="text-right tabular-nums" title={r.youUrl ?? undefined}>{pos(r.you)}</Td>
                {competitors.map((c) => <Td key={c.domain} className="text-right tabular-nums">{pos(r.positions[c.domain])}</Td>)}
                <Td className="text-right tabular-nums">{n0(r.searchVolume)}</Td>
                <Td className="text-right tabular-nums">{n0(r.difficulty)}</Td>
                <Td className="text-right tabular-nums">{r.cpc == null ? "—" : r.cpc.toFixed(2)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </BulkAction>
  );
}

export type LinkGapRowView = { domain: string; rank: number | null; linksTo: string[]; backlinks: number; alreadyProspect: boolean };

export function LinkGapTable({ rows, companyId, websiteId, canAdd }: { rows: LinkGapRowView[]; companyId: string; websiteId: string | null; canAdd: boolean }) {
  const selectable = rows.filter((r) => !r.alreadyProspect).map((r) => r.domain);
  return (
    <BulkAction items={selectable} url="/api/v1/backlink-checks/prospects" body={{ companyId, websiteId }} field="domains" label="Add as outreach prospects" ok={(r: { created: number }) => `${r.created} prospect(s) added to Backlinks`}>
      {(sel, toggle, all) => (
        <Table>
          <thead>
            <tr>
              <Th className="w-8">{canAdd && <input type="checkbox" aria-label="Select all" checked={!!selectable.length && sel.size === selectable.length} onChange={all} />}</Th>
              <Th>Referring domain</Th>
              <Th>Links to</Th>
              <Th className="text-right">Backlinks</Th>
              <Th className="text-right">Rank</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.domain}>
                <Td>{canAdd && !r.alreadyProspect && <input type="checkbox" aria-label={`Select ${r.domain}`} checked={sel.has(r.domain)} onChange={() => toggle(r.domain)} />}</Td>
                <Td>
                  <a href={`https://${r.domain}`} target="_blank" rel="noopener noreferrer" className="font-medium hover:text-brand-600">{r.domain}</a>
                  {r.alreadyProspect && <Badge tone="indigo" className="ml-2">in Backlinks</Badge>}
                </Td>
                <Td className="text-xs text-muted">{r.linksTo.join(", ")}</Td>
                <Td className="text-right tabular-nums">{n0(r.backlinks)}</Td>
                <Td className="text-right tabular-nums">{n0(r.rank)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </BulkAction>
  );
}
