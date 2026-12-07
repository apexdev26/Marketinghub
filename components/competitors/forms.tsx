"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Pencil, Plus, RefreshCw, Tag, Trash2 } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

type Opt = { id: string; name: string };

function useRun() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string | ((r: any) => string)) => {
    setBusy(true);
    try {
      const r = await fn();
      toast("success", typeof ok === "string" ? ok : ok(r));
      router.refresh();
      return r;
    } catch (e) {
      toast("error", (e as ClientApiError).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run, router };
}

type SyncSummary = { meta?: { found?: number; error?: string }; google?: { found?: number; error?: string } };
const adsSummary = (r: SyncSummary) =>
  [r.meta && (r.meta.error ? `Meta: ${r.meta.error}` : `Meta: ${r.meta.found} ads`), r.google && (r.google.error ? `Google: ${r.google.error}` : `Google: ${r.google.found} ads`)].filter(Boolean).join(" · ") || "Synced";

/**
 * POST a JSON body and show the result (refresh research, run a scan, sync ads…). `ok` may reference result fields as
 * {field}; `summary="ads"` formats an ad-sync result. (Props stay serialisable — server pages render this.)
 */
export function ApiButton({ url, body, label, ok, summary, icon = true, variant = "secondary" }: { url: string; body?: unknown; label: string; ok: string; summary?: "ads"; icon?: boolean; variant?: "primary" | "secondary" }) {
  const { busy, run } = useRun();
  const message = (r: Record<string, unknown>) => (summary === "ads" ? adsSummary(r as SyncSummary) : ok.replace(/\{(\w+)\}/g, (_, k) => String(r?.[k] ?? "")));
  return (
    <Button size="sm" variant={variant} loading={busy} onClick={() => run(() => api(url, { method: "POST", body }), message)}>
      {icon && <RefreshCw className="size-3.5" />} {label}
    </Button>
  );
}

export type CompetitorValue = { id?: string; name?: string; domain?: string; websiteId?: string | null; notes?: string | null; facebookPageId?: string | null; facebookPageName?: string | null; adSearchTerms?: string | null; adCountries?: string[]; googleAdvertiserId?: string | null };

export function CompetitorFormButton({ companyId, websites, value, label }: { companyId: string; websites: Opt[]; value?: CompetitorValue; label?: ReactNode }) {
  const { busy, run, router } = useRun();
  const [open, setOpen] = useState(false);
  const edit = !!value?.id;
  return (
    <>
      <Button size="sm" variant={edit ? "secondary" : "primary"} onClick={() => setOpen(true)}>
        {edit ? <Pencil className="size-3.5" /> : <Plus className="size-3.5" />} {label ?? (edit ? "Edit" : "Add competitor")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={edit ? "Edit competitor" : "Add a competitor"} description="Research uses only public sources and your connected SEO data provider — nothing is estimated by MarketingHub.">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const body = {
              name: fd.get("name"),
              domain: fd.get("domain"),
              websiteId: fd.get("websiteId") || null,
              notes: fd.get("notes"),
              facebookPageId: fd.get("facebookPageId"),
              facebookPageName: fd.get("facebookPageName"),
              adSearchTerms: fd.get("adSearchTerms"),
              adCountries: fd.get("adCountries"),
              googleAdvertiserId: fd.get("googleAdvertiserId"),
            };
            const r = await run(() => (edit ? api(`/api/v1/competitors/${value!.id}`, { method: "PATCH", body }) : api<{ id: string }>("/api/v1/competitors", { body: { ...body, companyId } })), edit ? "Competitor updated" : "Competitor added");
            if (r) {
              setOpen(false);
              if (!edit) router.push(`/competitors/${(r as { id: string }).id}`);
            }
          }}
        >
          <Field label="Name" required>
            <Input name="name" required minLength={2} defaultValue={value?.name} />
          </Field>
          <Field label="Domain" required hint="e.g. rivaldental.co.uk">
            <Input name="domain" required defaultValue={value?.domain} />
          </Field>
          <Field label="Compare with website" hint="Leave empty to compare with all of the company's sites" className="sm:col-span-2">
            <Select name="websiteId" defaultValue={value?.websiteId ?? ""}>
              <option value="">All websites</option>
              {websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <p className="text-xs font-semibold text-slate-600 sm:col-span-2">Public ad research (optional)</p>
          <Field label="Facebook Page ID" hint="Numeric — from the page's Ad Library URL (view_all_page_id=…)">
            <Input name="facebookPageId" inputMode="numeric" defaultValue={value?.facebookPageId ?? ""} />
          </Field>
          <Field label="Facebook Page name">
            <Input name="facebookPageName" defaultValue={value?.facebookPageName ?? ""} />
          </Field>
          <Field label="Ad Library search terms" hint="Used when the Page ID isn't known">
            <Input name="adSearchTerms" maxLength={100} defaultValue={value?.adSearchTerms ?? ""} />
          </Field>
          <Field label="Countries (Meta)" hint="2-letter codes, comma separated; empty = all">
            <Input name="adCountries" placeholder="GB, IE, DE" defaultValue={value?.adCountries?.join(", ") ?? ""} />
          </Field>
          <Field label="Google advertiser ID" hint="AR… from the Transparency Center URL (else the domain is searched)" className="sm:col-span-2">
            <Input name="googleAdvertiserId" defaultValue={value?.googleAdvertiserId ?? ""} />
          </Field>
          <Field label="Notes" className="sm:col-span-2">
            <Textarea name="notes" defaultValue={value?.notes ?? ""} />
          </Field>
          <div className="flex justify-end sm:col-span-2">
            <Button loading={busy}>{edit ? "Save" : "Add competitor"}</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function DeleteCompetitorButton({ id, name }: { id: string; name: string }) {
  const { run, router } = useRun();
  return (
    <ConfirmButton
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
      title={`Remove ${name}?`}
      message="Its recorded ads and ranking history are deleted. Domain research (metrics, keywords) stays in history."
      confirmLabel="Remove"
      onConfirm={async () => {
        if (await run(() => api(`/api/v1/competitors/${id}`, { method: "DELETE" }), "Competitor removed")) router.push("/competitors");
      }}
    >
      <Trash2 className="size-3.5" /> Remove
    </ConfirmButton>
  );
}

/** Numbers read off Ahrefs / Semrush / Moz (no API) — stored as "<tool> (manual)". */
export function ManualSnapshotButton({ companyId, domain }: { companyId: string; domain: string }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  const num = (v: FormDataEntryValue | null) => (v === null || v === "" ? null : Number(v));
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-3.5" /> Enter metrics
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Enter metrics for ${domain}`} description="Copied from another SEO tool. Saved as manual data labelled with the tool's name." size="sm">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const ok = await run(
              () => api("/api/v1/competitor-research/snapshot", { body: { companyId, domain, provider: fd.get("provider"), date: fd.get("date") || null, organicKeywords: num(fd.get("organicKeywords")), organicTraffic: num(fd.get("organicTraffic")), backlinks: num(fd.get("backlinks")), referringDomains: num(fd.get("referringDomains")), domainRank: num(fd.get("domainRank")), rankScale: fd.get("rankScale") || null } }),
              "Metrics saved (manual)",
            );
            if (ok) setOpen(false);
          }}
        >
          <Field label="Source tool" required>
            <Input name="provider" required placeholder="Ahrefs" list="seo-tools" />
            <datalist id="seo-tools"><option value="Ahrefs" /><option value="Semrush" /><option value="Moz" /><option value="Majestic" /><option value="Similarweb" /></datalist>
          </Field>
          <Field label="As of">
            <Input name="date" type="date" />
          </Field>
          <Field label="Organic keywords"><Input name="organicKeywords" type="number" min={0} /></Field>
          <Field label="Organic traffic (tool estimate)"><Input name="organicTraffic" type="number" min={0} /></Field>
          <Field label="Backlinks"><Input name="backlinks" type="number" min={0} /></Field>
          <Field label="Referring domains"><Input name="referringDomains" type="number" min={0} /></Field>
          <Field label="Authority score"><Input name="domainRank" type="number" min={0} max={1000} /></Field>
          <Field label="Score name" hint="e.g. DR (Ahrefs), DA (Moz)"><Input name="rankScale" /></Field>
          <div className="flex justify-end sm:col-span-2"><Button loading={busy}>Save</Button></div>
        </form>
      </Modal>
    </>
  );
}

export function ManualAdButton({ competitorId }: { competitorId: string }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-3.5" /> Record an ad
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Record a competitor ad" description="An ad you saw in the Meta Ad Library or Google Ads Transparency Center. Saved as manual entry.">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const ok = await run(
              () => api(`/api/v1/competitors/${competitorId}/ads`, { body: { platform: fd.get("platform"), title: fd.get("title"), body: fd.get("body"), landingUrl: fd.get("landingUrl"), libraryUrl: fd.get("libraryUrl"), format: fd.get("format") || null, startedAt: fd.get("startedAt"), endedAt: fd.get("endedAt"), isActive: fd.get("isActive") === "yes" ? true : fd.get("isActive") === "no" ? false : null, themes: fd.get("themes"), notes: fd.get("notes") } }),
              "Ad recorded",
            );
            if (ok) setOpen(false);
          }}
        >
          <Field label="Platform" required>
            <Select name="platform"><option value="META">Meta (Facebook / Instagram)</option><option value="GOOGLE">Google</option></Select>
          </Field>
          <Field label="Format">
            <Select name="format"><option value="">—</option><option value="text">Text</option><option value="image">Image</option><option value="video">Video</option></Select>
          </Field>
          <Field label="Headline" className="sm:col-span-2"><Input name="title" maxLength={500} /></Field>
          <Field label="Ad text" className="sm:col-span-2"><Textarea name="body" maxLength={5000} /></Field>
          <Field label="Landing page URL"><Input name="landingUrl" type="url" placeholder="https://" /></Field>
          <Field label="Public library link"><Input name="libraryUrl" type="url" placeholder="https://" /></Field>
          <Field label="Started"><Input name="startedAt" type="date" /></Field>
          <Field label="Ended"><Input name="endedAt" type="date" /></Field>
          <Field label="Running now?">
            <Select name="isActive"><option value="">Unknown</option><option value="yes">Yes</option><option value="no">No</option></Select>
          </Field>
          <Field label="Themes" hint="comma separated, e.g. discount, financing"><Input name="themes" /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea name="notes" /></Field>
          <div className="flex justify-end sm:col-span-2"><Button loading={busy}>Save ad</Button></div>
        </form>
      </Modal>
    </>
  );
}

/** Tag an ad's messaging / creative themes (works on synced and manual ads). */
export function AdThemes({ id, themes, notes, landingUrl, canDelete }: { id: string; themes: string[]; notes: string | null; landingUrl: string | null; canDelete: boolean }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline">
        <Tag className="size-3" /> {themes.length ? "Edit themes" : "Tag themes"}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Themes & notes" size="sm" footer={canDelete ? <Button size="sm" variant="danger" loading={busy} onClick={async () => (await run(() => api(`/api/v1/competitor-ads/${id}`, { method: "DELETE" }), "Ad deleted")) && setOpen(false)}>Delete ad</Button> : undefined}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const ok = await run(() => api(`/api/v1/competitor-ads/${id}`, { method: "PATCH", body: { themes: fd.get("themes"), notes: fd.get("notes"), landingUrl: fd.get("landingUrl") } }), "Saved");
            if (ok) setOpen(false);
          }}
        >
          <Field label="Themes" hint="comma separated — e.g. price, financing, before/after, urgency"><Input name="themes" defaultValue={themes.join(", ")} /></Field>
          <Field label="Landing page URL"><Input name="landingUrl" type="url" defaultValue={landingUrl ?? ""} /></Field>
          <Field label="Notes"><Textarea name="notes" defaultValue={notes ?? ""} /></Field>
          <div className="flex justify-end"><Button loading={busy}>Save</Button></div>
        </form>
      </Modal>
    </>
  );
}

export function BacklinkCheckForm({ companies, defaultCompanyId, defaultTarget, canRun }: { companies: Opt[]; defaultCompanyId?: string; defaultTarget?: string; canRun: boolean }) {
  const { busy, run, router } = useRun();
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const r = (await run(() => api<{ id: string }>("/api/v1/backlink-checks", { body: { companyId: fd.get("companyId"), target: fd.get("target") } }), "Backlink check finished")) as { id: string } | null;
        if (r) router.push(`/competitors/backlinks/${r.id}`);
      }}
    >
      <Field label="Domain or URL" className="flex-1">
        <Input name="target" required placeholder="competitor.com or https://competitor.com/page" defaultValue={defaultTarget} />
      </Field>
      <Field label="For company" className="sm:w-56">
        <Select name="companyId" defaultValue={defaultCompanyId}>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <Button loading={busy} disabled={!canRun} title={canRun ? undefined : "Running a check uses provider credits — ask a manager"}>Check backlinks</Button>
    </form>
  );
}

/** Selectable rows + one bulk action (track gap keywords, add link-gap prospects). */
export function BulkAction({ items, url, body, field, label, ok, children }: { items: string[]; url: string; body: Record<string, unknown>; field: string; label: string; ok: string | ((r: any) => string); children: (selected: Set<string>, toggle: (k: string) => void, all: () => void) => ReactNode }) {
  const { busy, run } = useRun();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  });
  const all = () => setSel((s) => (s.size === items.length ? new Set() : new Set(items)));
  return (
    <div>
      <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-2.5 text-xs">
        <span className="text-muted">{sel.size ? `${sel.size} selected` : "Select rows to act on them"}</span>
        <Button size="sm" disabled={!sel.size} loading={busy} onClick={async () => (await run(() => api(url, { body: { ...body, [field]: [...sel] } }), ok)) && setSel(new Set())}>
          {label}
        </Button>
      </div>
      {children(sel, toggle, all)}
    </div>
  );
}
