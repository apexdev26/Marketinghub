"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";

export function RunAuditButton({ websiteId, url, defaultMax, disabled }: { websiteId: string; url: string; defaultMax: number; disabled?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} disabled={disabled}>
        <Play className="size-3.5" /> {disabled ? "Running…" : "Run audit"}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Run SEO audit" description={url} size="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const a = await api<{ id: string }>("/api/v1/audits", { body: { websiteId, maxPages: Number(new FormData(e.currentTarget).get("maxPages")) } });
              toast("success", "Audit started — you'll be notified when it finishes");
              router.push(`/seo/audits/${a.id}`);
            } catch (err) {
              toast("error", (err as ClientApiError).message);
              setBusy(false);
            }
          }}
        >
          <Field label="Maximum pages to crawl" hint="1–500. Larger sites take longer (≈ 1–3 s per page).">
            <Input name="maxPages" type="number" min={1} max={500} defaultValue={defaultMax} />
          </Field>
          <p className="mt-3 text-xs text-muted">The crawler respects robots.txt, checks the XML sitemap, internal & external links, metadata, headings, images, indexability and mobile viewport, and runs PageSpeed Insights on the homepage.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button loading={busy}>Start audit</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function ScheduleSelect({ websiteId, value }: { websiteId: string; value: string }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <select
      defaultValue={value}
      aria-label="Audit schedule"
      className="h-8 rounded-md border border-line bg-white px-2 text-xs"
      onChange={async (e) => {
        try {
          await api(`/api/v1/websites/${websiteId}/audit-schedule`, { method: "PUT", body: { frequency: e.target.value } });
          toast("success", e.target.value === "NONE" ? "Scheduled audits turned off" : `Audits scheduled ${e.target.value.toLowerCase()}`);
          router.refresh();
        } catch (err) {
          toast("error", (err as ClientApiError).message);
        }
      }}
    >
      <option value="NONE">Manual only</option>
      <option value="WEEKLY">Weekly</option>
      <option value="MONTHLY">Monthly</option>
    </select>
  );
}

/** Refreshes the page every few seconds while an audit is running. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}
