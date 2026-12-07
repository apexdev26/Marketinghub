"use client";

import { useState } from "react";
import { CheckCircle2, ScanSearch, XCircle } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Input } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function UrlInspector({ accountId, enabled }: { accountId: string; enabled: boolean }) {
  const [url, setUrl] = useState("");
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!enabled) return <p className="text-sm text-muted">URL inspection needs a connected Search Console property.</p>;
  const idx = res?.indexStatusResult;
  return (
    <div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr("");
          setRes(null);
          try {
            setRes(await api(`/api/v1/google/sources/gsc/${accountId}/inspect`, { body: { url } }));
          } catch (e2) {
            setErr((e2 as ClientApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/page" type="url" required />
        <Button loading={busy}>
          <ScanSearch className="size-4" /> Inspect
        </Button>
      </form>
      {err && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      {idx && (
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2 flex items-center gap-2 font-medium">
            {idx.verdict === "PASS" ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-rose-500" />} {idx.coverageState ?? idx.verdict}
          </div>
          {[
            ["Indexing allowed", idx.indexingState],
            ["robots.txt", idx.robotsTxtState],
            ["Page fetch", idx.pageFetchState],
            ["Last crawl", idx.lastCrawlTime ? new Date(idx.lastCrawlTime).toLocaleString() : "—"],
            ["Google-selected canonical", idx.googleCanonical],
            ["User-declared canonical", idx.userCanonical],
            ["Mobile usability", res.mobileUsabilityResult?.verdict ?? "—"],
          ].map(([k, v]) => (
            <div key={k as string}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="break-all">{String(v ?? "—")}</dd>
            </div>
          ))}
          <div className="sm:col-span-2">
            <Badge tone="green">Live API</Badge> <span className="text-xs text-muted">Google URL Inspection API</span>
          </div>
        </dl>
      )}
    </div>
  );
}
