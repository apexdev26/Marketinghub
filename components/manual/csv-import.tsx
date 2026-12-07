"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { RefreshCw, Upload } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Field, Input } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";

type Result = { valid: number; failed: number; errors: { row: number; message: string }[] };

/** Dry-run preview → import for manual (non-API) data. Everything imported is labelled "Manual entry". */
export function CsvImportButton({ url, title, help, label = "Import CSV" }: { url: string; title: string; help: ReactNode; label?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (dry: boolean) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    if (dry) fd.append("dryRun", "1");
    setBusy(true);
    try {
      const r = await api<Result>(url, { form: fd });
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
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Upload className="size-3.5" /> {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={title} description="Rows replace existing rows for the same date. Data is labelled “Manual entry”." footer={preview ? <Button onClick={() => send(false)} loading={busy} disabled={!preview.valid}>Import {preview.valid} rows</Button> : <Button onClick={() => send(true)} loading={busy} disabled={!file}>Preview</Button>}>
        <div className="space-y-3 text-sm">
          <div className="text-xs text-muted">{help}</div>
          <Field label="File (.csv or .xlsx)">
            <Input type="file" accept=".csv,.xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
          </Field>
          {preview && (
            <div className="rounded-lg border border-line p-3">
              <p className="flex gap-2">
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

export function SyncButton({ url, label = "Sync now" }: { url: string; label?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api<Record<string, unknown>>(url, { method: "POST" });
          toast("success", r.skipped ? `Skipped: ${r.skipped}` : `Synced${r.rows != null ? ` — ${r.rows} metric rows` : r.days != null ? ` — ${r.days} days, ${r.posts} posts` : ""}`);
          router.refresh();
        } catch (e) {
          toast("error", (e as ClientApiError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <RefreshCw className="size-3.5" /> {label}
    </Button>
  );
}
