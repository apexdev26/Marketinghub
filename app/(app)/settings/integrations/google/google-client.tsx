"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Link2, RefreshCw, Search, Trash2, Unplug, Upload } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

type Item = { kind: "ga4" | "gsc" | "gbp" | "ads"; externalId: string; label: string; detail: string; linked: boolean };
type Website = { id: string; name: string; url: string };

export function ConnectForm({ companyId, configured, adsReady }: { companyId: string; configured: boolean; adsReady?: boolean }) {
  const [products, setProducts] = useState<string[]>(["ga4", "gsc", "gbp"]);
  const toggle = (p: string) => setProducts((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
  return (
    <div className="flex flex-wrap items-center gap-4">
      {[
        ["ga4", "Google Analytics 4"],
        ["gsc", "Search Console"],
        ["gbp", "Business Profile"],
        ["ads", adsReady ? "Google Ads" : "Google Ads (needs developer token)"],
        ["sheets", "Google Sheets (report export)"],
      ].map(([k, l]) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-brand-600" checked={products.includes(k)} onChange={() => toggle(k)} /> {l}
        </label>
      ))}
      <a
        href={configured && products.length ? `/api/v1/oauth/google/start?companyId=${companyId}&products=${products.join(",")}` : undefined}
        aria-disabled={!configured || !products.length}
        className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-medium text-white shadow-sm ${configured && products.length ? "bg-brand-600 hover:bg-brand-700" : "pointer-events-none bg-slate-300"}`}
      >
        <Link2 className="size-4" /> Connect Google account
      </a>
    </div>
  );
}

export function DiscoverButton({ integrationId, websites, label }: { integrationId: string; websites: Website[]; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    setItems(null);
    setError("");
    try {
      setItems(await api<Item[]>(`/api/v1/google/connections/${integrationId}/discover`));
    } catch (e) {
      setError((e as ClientApiError).message);
    }
  };
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setOpen(true);
          load();
        }}
      >
        <Search className="size-3.5" /> Find {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Available ${label}`} description="Everything this Google login can access. Link the ones that belong to this company." size="lg">
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {!items && !error && <p className="text-sm text-muted">Loading from Google…</p>}
        {items?.length === 0 && <p className="text-sm text-muted">This Google login can't access any {label}. Ask the client to grant access to {`the account you connected`}.</p>}
        <ul className="divide-y divide-line">
          {items?.map((it) => (
            <li key={it.externalId} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{it.label}</p>
                <p className="truncate text-xs text-muted">{it.detail}</p>
              </div>
              {it.linked ? (
                <Badge tone="green">Linked</Badge>
              ) : (
                <form
                  className="flex items-center gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(it.externalId);
                    try {
                      const websiteId = new FormData(e.currentTarget).get("websiteId") || null;
                      await api(`/api/v1/google/connections/${integrationId}/link`, { body: { externalId: it.externalId, websiteId } });
                      toast("success", `Linked ${it.label} — first sync started (up to 90 days of history)`);
                      await load();
                      router.refresh();
                    } catch (err) {
                      toast("error", (err as ClientApiError).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {(it.kind === "ga4" || it.kind === "gsc") && (
                    <select name="websiteId" aria-label="Website" className="h-8 rounded-md border border-line bg-white px-2 text-xs">
                      <option value="">No website</option>
                      {websites.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <Button size="sm" loading={busy === it.externalId}>
                    Link
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}

export function DisconnectButton({ integrationId, label }: { integrationId: string; label: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
      title={`Disconnect ${label}?`}
      message="The token is revoked at Google and deleted here. Linked sources stop syncing but their historical data is kept (marked inactive)."
      confirmLabel="Disconnect"
      onConfirm={async () => {
        await api(`/api/v1/google/connections/${integrationId}/disconnect`, { method: "POST" });
        router.refresh();
      }}
    >
      <Unplug className="size-3.5" /> Disconnect
    </ConfirmButton>
  );
}

export function SourceActions({ kind, id, manual, connected, canManage, canAdmin }: { kind: "ga4" | "gsc" | "gbp"; id: string; manual: boolean; connected: boolean; canManage: boolean; canAdmin: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <span className="flex items-center gap-1">
      {!manual && connected && canManage && (
        <Button
          size="sm"
          variant="ghost"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await api<Record<string, unknown>>(`/api/v1/google/sources/${kind}/${id}/sync`, { method: "POST" });
              toast("success", `Synced${r.rows != null ? ` — ${r.rows} rows` : r.reviews != null ? ` — ${r.reviews} reviews` : ""}`);
              router.refresh();
            } catch (e) {
              toast("error", (e as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw className="size-3.5" /> Sync now
        </Button>
      )}
      {manual && kind !== "gbp" && canManage && <ManualImport kind={kind} id={id} />}
      {canAdmin && (
        <ConfirmButton
          className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
          title="Unlink and delete stored data?"
          message="This removes the source and all data synced/imported for it from MarketingHub. Data in Google is not affected."
          confirmLabel="Unlink"
          onConfirm={async () => {
            await api(`/api/v1/google/sources/${kind}/${id}`, { method: "DELETE" });
            router.refresh();
          }}
        >
          <Trash2 className="size-4" />
        </ConfirmButton>
      )}
    </span>
  );
}

export function WebsiteSelect({ kind, id, value, websites, disabled }: { kind: "ga4" | "gsc"; id: string; value: string | null; websites: Website[]; disabled?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <select
      aria-label="Website"
      defaultValue={value ?? ""}
      disabled={disabled}
      className="h-8 rounded-md border border-line bg-white px-2 text-xs"
      onChange={async (e) => {
        try {
          await api(`/api/v1/google/sources/${kind}/${id}`, { method: "PATCH", body: { websiteId: e.target.value || null } });
          toast("success", "Website updated");
          router.refresh();
        } catch (err) {
          toast("error", (err as ClientApiError).message);
        }
      }}
    >
      <option value="">No website</option>
      {websites.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </select>
  );
}

function ManualImport({ kind, id }: { kind: "ga4" | "gsc"; id: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ valid: number; failed: number; errors: { row: number; message: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (dry: boolean) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    if (dry) fd.append("dryRun", "1");
    setBusy(true);
    try {
      const r = await api<{ valid: number; failed: number; errors: { row: number; message: string }[] }>(`/api/v1/google/sources/${kind}/${id}/import`, { form: fd });
      if (dry) setPreview(r);
      else {
        toast("success", `Imported ${r.valid} rows (manual data)`);
        setOpen(false);
        setPreview(null);
        router.refresh();
      }
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Upload className="size-3.5" /> Import CSV
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Import manual data" description="Rows replace existing rows for the same date (and breakdown). Data is labelled “Manual entry”." footer={preview ? <Button onClick={() => send(false)} loading={busy} disabled={!preview.valid}>Import {preview.valid} rows</Button> : <Button onClick={() => send(true)} loading={busy} disabled={!file}>Preview</Button>}>
        <div className="space-y-3 text-sm">
          <p className="text-xs text-muted">
            {kind === "ga4" ? (
              <>Columns: <code>Date</code> (YYYY-MM-DD), <code>Users</code>, <code>New users</code>, <code>Sessions</code>, <code>Engaged sessions</code>, <code>Engagement time (s)</code>, <code>Key events</code>. Optional <code>Dimension</code> (total/channel/page/country/device) + <code>Value</code>.</>
            ) : (
              <>Columns: <code>Date</code> (YYYY-MM-DD), <code>Clicks</code>, <code>Impressions</code>, <code>CTR</code>, <code>Position</code>. Optional one of <code>Query</code> / <code>Page</code> / <code>Country</code> / <code>Device</code> per row.</>
            )}
          </p>
          <Field label="File (.csv or .xlsx)">
            <Input type="file" accept=".csv,.xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
          </Field>
          {preview && (
            <div className="rounded-lg border border-line p-3">
              <p>
                <Badge tone="green">{preview.valid} valid</Badge> {preview.failed > 0 && <Badge tone="red">{preview.failed} with errors</Badge>}
              </p>
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">
                {preview.errors.map((e, i) => (
                  <li key={i} className="rounded bg-rose-50 px-2 py-1 text-rose-800">Row {e.row}: {e.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

export function AddManualSource({ companyId, websites }: { companyId: string; websites: Website[] }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"ga4" | "gsc" | "gbp">("ga4");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Add manual source
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a manual data source" description="For properties without API access. Everything entered or imported is labelled “Manual entry”." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setBusy(true);
            try {
              await api(`/api/v1/google/sources/${kind}`, { body: { companyId, name: fd.get("name"), websiteId: fd.get("websiteId") || null, address: fd.get("address") || undefined, phone: fd.get("phone") || undefined, website: fd.get("website") || undefined, category: fd.get("category") || undefined } });
              toast("success", "Manual source added");
              setOpen(false);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Type">
            <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="ga4">Analytics (daily metrics via CSV)</option>
              <option value="gsc">Search performance (daily metrics via CSV)</option>
              <option value="gbp">Business Profile (enter reviews by hand)</option>
            </Select>
          </Field>
          <Field label={kind === "gbp" ? "Business name" : "Name"} required>
            <Input name="name" required placeholder={kind === "gsc" ? "https://example.com/" : undefined} />
          </Field>
          {kind !== "gbp" ? (
            <Field label="Website">
              <Select name="websiteId">
                <option value="">—</option>
                {websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
          ) : (
            <>
              <Field label="Address"><Input name="address" /></Field>
              <Field label="Phone"><Input name="phone" /></Field>
              <Field label="Website"><Input name="website" type="url" placeholder="https://" /></Field>
              <Field label="Primary category"><Input name="category" /></Field>
            </>
          )}
          <div className="flex justify-end">
            <Button loading={busy}>Add</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
