import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui";
import { fmtDate } from "@/lib/utils";
import { AdThemes } from "./forms";

export const n0 = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString());

/** Provenance chip for research data: Live API (provider) / Manual (tool) / Estimate. */
export function ProvenanceChip({ source, provider, at, estimate }: { source: string; provider?: string | null; at?: Date | string | null; estimate?: boolean }) {
  const tone = estimate ? "amber" : source === "API" ? "green" : "blue";
  const text = estimate ? "Estimate" : source === "API" ? "API" : "Manual";
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-[10px] text-muted">
      <Badge tone={tone}>{text}</Badge>
      {provider && <span>{provider}</span>}
      {at && <span>· {fmtDate(at)}</span>}
    </span>
  );
}

export function SourcesHint({ dataForSeo, adLibrary, admin, what }: { dataForSeo: boolean; adLibrary?: boolean; admin: boolean; what: "seo" | "ads" | "backlinks" }) {
  const missing = what === "ads" ? [!adLibrary && "Meta Ad Library", !dataForSeo && "DataForSEO (Google Ads Transparency Center data)"].filter(Boolean) : !dataForSeo ? ["DataForSEO"] : [];
  if (!missing.length) return null;
  return (
    <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
      {missing.join(" and ")} {missing.length > 1 ? "aren't" : "isn't"} configured
      {admin ? (
        <>
          {" "}— <Link className="font-medium underline" href="/settings/integrations">add the credentials</Link>, or
        </>
      ) : (
        " —"
      )}{" "}
      {what === "ads" ? "record ads you find in the public libraries by hand." : what === "backlinks" ? "import a backlink export (Ahrefs, Semrush, Majestic) as manual data." : "enter metrics or import keyword exports from Ahrefs/Semrush as manual data."}
    </p>
  );
}

export type AdView = {
  id: string;
  platform: string;
  externalId: string;
  advertiserName: string | null;
  titles: string[];
  bodies: string[];
  descriptions: string[];
  captions: string[];
  landingUrl: string | null;
  libraryUrl: string | null;
  previewUrl: string | null;
  format: string | null;
  publisherPlatforms: string[];
  isActive: boolean | null;
  startedAt: Date | null;
  endedAt: Date | null;
  firstSeenAt: Date;
  euReach: number | null;
  spendLower: number | null;
  spendUpper: number | null;
  impressionsLower: number | null;
  impressionsUpper: number | null;
  currency: string | null;
  themes: string[];
  notes: string | null;
  source: string;
  provider: string | null;
  createdById: string | null;
  competitor?: { id: string; name: string };
};

const range = (lo: number | null, hi: number | null, fmt: (n: number) => string) => (lo == null && hi == null ? null : hi == null ? `${fmt(lo!)}+` : `${fmt(lo ?? 0)} – ${fmt(hi)}`);

export function AdCard({ ad, canDelete }: { ad: AdView; canDelete: boolean }) {
  const spend = range(ad.spendLower, ad.spendUpper, (n) => `${ad.currency ?? ""} ${n.toLocaleString()}`.trim());
  const impressions = range(ad.impressionsLower, ad.impressionsUpper, (n) => n.toLocaleString());
  const days = ad.startedAt ? Math.max(1, Math.round(((ad.endedAt?.getTime() ?? Date.now()) - ad.startedAt.getTime()) / 864e5)) : null;
  return (
    <div className="flex flex-col rounded-xl border border-line bg-white p-4 shadow-card">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <Badge tone={ad.platform === "META" ? "indigo" : "blue"}>{ad.platform === "META" ? "Meta" : "Google"}</Badge>
        {ad.isActive === true ? <Badge tone="green">Active</Badge> : ad.isActive === false ? <Badge>Inactive</Badge> : <Badge>Status unknown</Badge>}
        {ad.format && <Badge>{ad.format}</Badge>}
        <Badge tone={ad.source === "API" ? "green" : "blue"}>{ad.source === "API" ? "Public library" : "Manual"}</Badge>
      </div>
      {ad.competitor && (
        <Link href={`/competitors/${ad.competitor.id}?tab=ads`} className="mb-1 text-xs font-semibold text-brand-700 hover:underline">
          {ad.competitor.name}
        </Link>
      )}
      {ad.previewUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={ad.previewUrl} alt="Ad preview" loading="lazy" referrerPolicy="no-referrer" className="mb-2 max-h-48 w-full rounded-lg border border-line object-contain" />
      )}
      {ad.titles[0] && <p className="text-sm font-semibold text-ink">{ad.titles[0]}</p>}
      {ad.bodies[0] && <p className="mt-1 line-clamp-5 whitespace-pre-line text-sm text-slate-700">{ad.bodies[0]}</p>}
      {ad.descriptions[0] && <p className="mt-1 text-xs text-muted">{ad.descriptions[0]}</p>}
      {!ad.titles.length && !ad.bodies.length && <p className="text-xs italic text-muted">{ad.platform === "GOOGLE" ? "The Transparency Center shares the creative preview, not its text — open it for details." : "No text in this ad"}</p>}
      {(ad.bodies.length > 1 || ad.titles.length > 1) && <p className="mt-1 text-[11px] text-muted">{Math.max(ad.bodies.length, ad.titles.length)} text variations</p>}
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted">
        <dt>Running</dt>
        <dd className="text-slate-700">{ad.startedAt ? `${fmtDate(ad.startedAt)} → ${ad.endedAt ? fmtDate(ad.endedAt) : "now"}${days ? ` (${days} d)` : ""}` : "dates not published"}</dd>
        {(ad.captions[0] || ad.landingUrl) && (
          <>
            <dt>Landing</dt>
            <dd className="truncate text-slate-700" title={ad.landingUrl ?? ad.captions[0]}>{ad.landingUrl ?? ad.captions[0]}</dd>
          </>
        )}
        {ad.publisherPlatforms.length > 0 && (
          <>
            <dt>Placements</dt>
            <dd className="text-slate-700">{ad.publisherPlatforms.map((p) => p.toLowerCase()).join(", ")}</dd>
          </>
        )}
        {ad.euReach != null && (
          <>
            <dt>EU reach</dt>
            <dd className="text-slate-700">{ad.euReach.toLocaleString()} (published by Meta)</dd>
          </>
        )}
        <dt>Spend</dt>
        <dd className="text-slate-700">{spend ? `${spend} (range published by Meta)` : "Not publicly available"}</dd>
        {impressions && (
          <>
            <dt>Impressions</dt>
            <dd className="text-slate-700">{impressions} (range)</dd>
          </>
        )}
      </dl>
      {ad.themes.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {ad.themes.map((t) => <Badge key={t} tone="violet">{t}</Badge>)}
        </div>
      )}
      {ad.notes && <p className="mt-2 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">{ad.notes}</p>}
      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        <AdThemes id={ad.id} themes={ad.themes} notes={ad.notes} landingUrl={ad.landingUrl} canDelete={canDelete && ad.source === "MANUAL"} />
        {ad.libraryUrl && (
          <a href={ad.libraryUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-brand-600">
            View in library <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </div>
  );
}
