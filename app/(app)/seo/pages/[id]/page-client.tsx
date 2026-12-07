"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, CircleAlert, Gauge, RefreshCw, ScanSearch, TriangleAlert } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, SourceBadge } from "@/components/ui";
import { useToast } from "@/components/ui/client";
import { cn, fmtDateTime } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */

export function AnalyzeButtons({ pageId, hasAnalysis }: { pageId: string; hasAnalysis: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const go = async (key: string, url: string, body: unknown, msg: string) => {
    setBusy(key);
    try {
      await api(url, { method: "POST", body });
      toast("success", msg);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <Button variant="secondary" loading={busy === "a"} onClick={() => go("a", `/api/v1/seo/pages/${pageId}/analyze`, {}, "Page analysed")}>
        {hasAnalysis ? <RefreshCw className="size-4" /> : <ScanSearch className="size-4" />} {hasAnalysis ? "Re-analyse page" : "Analyse page"}
      </Button>
      <Button variant="secondary" loading={busy === "m"} onClick={() => go("m", `/api/v1/seo/pages/${pageId}/pagespeed`, { strategy: "mobile" }, "PageSpeed (mobile) updated")}>
        <Gauge className="size-4" /> PageSpeed mobile
      </Button>
      <Button variant="secondary" loading={busy === "d"} onClick={() => go("d", `/api/v1/seo/pages/${pageId}/pagespeed`, { strategy: "desktop" }, "PageSpeed (desktop) updated")}>
        <Gauge className="size-4" /> Desktop
      </Button>
    </>
  );
}

export function Checklist({ pageId, items, autoChecks, canEdit }: { pageId: string; items: { key: string; label: string; done: boolean; note: string | null }[]; autoChecks?: Record<string, boolean>; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [state, setState] = useState(items);
  const done = state.filter((i) => i.done).length;
  const toggle = async (key: string, value: boolean) => {
    setState((s) => s.map((i) => (i.key === key ? { ...i, done: value } : i)));
    try {
      await api(`/api/v1/seo/pages/${pageId}/checklist`, { method: "POST", body: { items: [{ key, done: value }] } });
      router.refresh();
    } catch (e) {
      setState((s) => s.map((i) => (i.key === key ? { ...i, done: !value } : i)));
      toast("error", (e as ClientApiError).message);
    }
  };
  return (
    <div>
      <div className="mb-3 flex items-center justify-between text-xs text-muted">
        <span>
          {done}/{state.length} complete
        </span>
        {autoChecks && <span>Auto-check = result of the last live analysis (tick items yourself once verified)</span>}
      </div>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {state.map((i) => {
          const auto = autoChecks?.[i.key];
          return (
            <li key={i.key} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" className="size-4 accent-brand-600" checked={i.done} disabled={!canEdit} onChange={(e) => toggle(i.key, e.target.checked)} aria-label={i.label} />
              <span className={cn("flex-1 text-sm", i.done && "text-muted line-through")}>{i.label}</span>
              {auto !== undefined && (auto ? <Badge tone="green">auto: pass</Badge> : <Badge tone="amber">auto: needs work</Badge>)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Recommendations({ recs }: { recs: { key: string; severity: string; message: string }[] }) {
  const order = { error: 0, warning: 1, ok: 2 } as Record<string, number>;
  return (
    <ul className="space-y-1.5">
      {[...recs].sort((a, b) => order[a.severity] - order[b.severity]).map((r) => (
        <li key={r.key} className="flex items-start gap-2 text-sm">
          {r.severity === "ok" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" /> : r.severity === "error" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-rose-500" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />}
          <span className={r.severity === "ok" ? "text-slate-500" : "text-slate-800"}>{r.message}</span>
        </li>
      ))}
    </ul>
  );
}

const cwv = (v: number | null | undefined, good: number, poor: number) => (v == null ? "slate" : v <= good ? "green" : v <= poor ? "amber" : "red");

export function PageSpeedPanel({ data }: { data: Record<string, any> | null }) {
  const strategies = (["mobile", "desktop"] as const).filter((s) => data?.[s]);
  if (!strategies.length) return <p className="text-sm text-muted">No PageSpeed test yet. Run one above (Google PageSpeed Insights API).</p>;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {strategies.map((s) => {
        const r = data![s];
        return (
          <div key={s} className="rounded-lg border border-line p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold capitalize">{s}</span>
              <span className="flex items-center gap-2">
                <SourceBadge source="API" />
                <span className="text-[11px] text-muted">{fmtDateTime(r.fetchedAt)}</span>
              </span>
            </div>
            <div className="mb-3 grid grid-cols-4 gap-2 text-center">
              {[
                ["Performance", r.performance],
                ["SEO", r.seo],
                ["Accessibility", r.accessibility],
                ["Best practices", r.bestPractices],
              ].map(([l, v]) => (
                <div key={l as string}>
                  <div className={cn("mx-auto flex size-11 items-center justify-center rounded-full border-4 text-sm font-semibold", v == null ? "border-slate-200" : (v as number) >= 90 ? "border-emerald-400 text-emerald-700" : (v as number) >= 50 ? "border-amber-400 text-amber-700" : "border-rose-400 text-rose-700")}>{v ?? "—"}</div>
                  <div className="mt-1 text-[10px] text-muted">{l as string}</div>
                </div>
              ))}
            </div>
            <p className="mb-1 text-xs font-medium text-muted">Lab metrics (Lighthouse)</p>
            <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
              <Badge tone={cwv(r.lab.lcpMs, 2500, 4000)}>LCP {r.lab.lcpMs != null ? `${(r.lab.lcpMs / 1000).toFixed(1)}s` : "—"}</Badge>
              <Badge tone={cwv(r.lab.cls, 0.1, 0.25)}>CLS {r.lab.cls ?? "—"}</Badge>
              <Badge tone={cwv(r.lab.tbtMs, 200, 600)}>TBT {r.lab.tbtMs ?? "—"}ms</Badge>
              <Badge>FCP {r.lab.fcpMs != null ? `${(r.lab.fcpMs / 1000).toFixed(1)}s` : "—"}</Badge>
            </div>
            <p className="mb-1 text-xs font-medium text-muted">Core Web Vitals — real users (CrUX)</p>
            {r.field ? (
              <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
                <Badge tone={cwv(r.field.lcpMs, 2500, 4000)}>LCP {r.field.lcpMs != null ? `${(r.field.lcpMs / 1000).toFixed(1)}s` : "—"}</Badge>
                <Badge tone={cwv(r.field.inpMs, 200, 500)}>INP {r.field.inpMs ?? "—"}ms</Badge>
                <Badge tone={cwv(r.field.cls, 0.1, 0.25)}>CLS {r.field.cls ?? "—"}</Badge>
                {r.field.category && <Badge tone={r.field.category === "FAST" ? "green" : r.field.category === "AVERAGE" ? "amber" : "red"}>{r.field.category}</Badge>}
              </div>
            ) : (
              <p className="mb-3 text-xs text-muted">Not enough real-user data for this URL in Google&apos;s CrUX dataset.</p>
            )}
            {r.opportunities?.length > 0 && (
              <>
                <p className="mb-1 text-xs font-medium text-muted">Top opportunities</p>
                <ul className="space-y-0.5 text-xs text-slate-700">
                  {r.opportunities.map((o: any) => (
                    <li key={o.id}>
                      {o.title} <span className="text-muted">(~{(o.savingsMs / 1000).toFixed(1)}s)</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
