"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileUp, Upload } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Field, Select } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";
import { RESOURCES, type ResourceKey } from "@/lib/seo/defs";

type Result = { total: number; created: number; updated: number; failed: number; errors: { row: number; message: string }[]; mapped: Record<string, string>; unmapped: string[]; dryRun: boolean };
type Lookup = { companies: { id: string; name: string }[]; projects: { id: string; name: string }[]; websites: { id: string; name: string; url: string }[] };

/** CSV/Excel import with a dry-run preview (column mapping, new vs updated rows, row errors) before writing. */
export function ImportButton({ resource, defaultCompanyId }: { resource: ResourceKey; defaultCompanyId?: string }) {
  const def = RESOURCES[resource];
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [companyId, setCompanyId] = useState(defaultCompanyId ?? "");
  const [websiteId, setWebsiteId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ companies: [], projects: [], websites: [] });
  const [preview, setPreview] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && def.scope === "company") api<Lookup>(`/api/v1/lookup${companyId ? `?companyId=${companyId}` : ""}`).then(setLookup);
  }, [open, companyId, def.scope]);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setError("");
  };
  const send = async (dryRun: boolean) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    if (companyId) fd.append("companyId", companyId);
    if (websiteId) fd.append("websiteId", websiteId);
    if (projectId) fd.append("projectId", projectId);
    if (dryRun) fd.append("dryRun", "1");
    setBusy(true);
    setError("");
    try {
      const r = await api<Result>(`/api/v1/seo/${resource}/import`, { form: fd });
      if (dryRun) setPreview(r);
      else {
        toast(r.failed ? "error" : "success", `Imported: ${r.created} new, ${r.updated} updated${r.failed ? `, ${r.failed} failed` : ""}`);
        if (!r.failed) {
          setOpen(false);
          reset();
        } else setPreview(r);
        router.refresh();
      }
    } catch (e) {
      setError((e as ClientApiError).message);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const hasWebsite = def.fields.some((f) => f.type === "website");
  const hasProject = def.fields.some((f) => f.type === "project");

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Upload className="size-4" /> Import
      </Button>
      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          reset();
        }}
        title={`Import ${def.title.toLowerCase()}`}
        description="Upload CSV or Excel (.xlsx). Existing records are matched and updated; new ones are created. You'll see a preview first."
        size="lg"
        footer={
          <>
            <a href={`/api/v1/seo/${resource}/import`} className="mr-auto inline-flex items-center gap-1.5 text-xs font-medium text-brand-600 hover:underline">
              <Download className="size-3.5" /> Download template
            </a>
            {preview && !preview.dryRun ? null : preview ? (
              <Button onClick={() => send(false)} loading={busy} disabled={preview.created + preview.updated === 0}>
                Import {preview.created + preview.updated} rows
              </Button>
            ) : (
              <Button onClick={() => send(true)} loading={busy} disabled={!file || (def.scope === "company" && !companyId)}>
                Preview import
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          {def.scope === "company" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Company" required>
                <Select value={companyId} onChange={(e) => { setCompanyId(e.target.value); setWebsiteId(""); setProjectId(""); setPreview(null); }}>
                  <option value="">Select…</option>
                  {lookup.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              {hasWebsite && (
                <Field label="Default website" hint="Used when a row has none">
                  <Select value={websiteId} onChange={(e) => { setWebsiteId(e.target.value); setPreview(null); }} disabled={!companyId}>
                    <option value="">—</option>
                    {lookup.websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </Select>
                </Field>
              )}
              {hasProject && (
                <Field label="Default project" hint="Used when a row has none">
                  <Select value={projectId} onChange={(e) => { setProjectId(e.target.value); setPreview(null); }} disabled={!companyId}>
                    <option value="">—</option>
                    {lookup.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                </Field>
              )}
            </div>
          )}
          <button type="button" onClick={() => input.current?.click()} className="flex w-full flex-col items-center gap-1 rounded-lg border-2 border-dashed border-line px-4 py-6 text-sm text-muted hover:border-brand-300">
            <FileUp className="size-5 text-slate-400" />
            {file ? <span className="font-medium text-ink">{file.name}</span> : "Choose a .csv or .xlsx file (max 5,000 rows, 10 MB)"}
          </button>
          <input ref={input} type="file" accept=".csv,.xlsx" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
          {error && <p className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{error}</p>}
          {preview && (
            <div className="space-y-3 rounded-lg border border-line p-4 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {preview.dryRun ? "Preview" : "Result"}: {preview.total} rows
                <Badge tone="green">{preview.created} new</Badge>
                <Badge tone="blue">{preview.updated} update existing</Badge>
                {preview.failed > 0 && <Badge tone="red">{preview.failed} with errors</Badge>}
              </p>
              <div>
                <p className="mb-1 text-xs font-medium text-muted">Column mapping</p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(preview.mapped).map(([h, k]) => (
                    <Badge key={h} tone="indigo"><CheckCircle2 className="size-3" />{h} → {def.fields.find((f) => f.key === k)?.label}</Badge>
                  ))}
                  {preview.unmapped.map((h) => <Badge key={h}>ignored: {h}</Badge>)}
                </div>
              </div>
              {preview.errors.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-medium text-rose-700">Rows that will be skipped</p>
                  <ul className="max-h-48 space-y-1 overflow-y-auto text-xs scrollbar-thin">
                    {preview.errors.map((e, i) => <li key={i} className="rounded bg-rose-50 px-2 py-1 text-rose-800">Row {e.row}: {e.message}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
