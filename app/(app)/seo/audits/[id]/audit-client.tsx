"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, FilePlus2, GitCompare } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button } from "@/components/ui";
import { useToast } from "@/components/ui/client";
import { ISSUE_TYPES } from "@/lib/seo/issues";
import { NewTaskButton } from "@/components/forms/task-form";
import { cn, fmtDateTime } from "@/lib/utils";

type Issue = { id: string; url: string; detail: string | null };

export function IssueRow({ auditId, type, count, severity, companyId, websiteUrl, canAssign, userId }: { auditId: string; type: string; count: number; severity: string; companyId: string; websiteUrl: string; canAssign: boolean; userId: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Issue[] | null>(null);
  const [page, setPage] = useState(1);
  const meta = ISSUE_TYPES[type];
  const load = async (p: number) => {
    const r = await api<{ issues: Issue[] }>(`/api/v1/audits/${auditId}?type=${type}&page=${p}&pageSize=50`);
    setItems((prev) => (p === 1 ? r.issues : [...(prev ?? []), ...r.issues]));
    setPage(p);
  };
  return (
    <li className="border-b border-line/70 last:border-0">
      <div className="flex items-center gap-3 px-5 py-3">
        <button
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => {
            setOpen((o) => !o);
            if (!items) load(1);
          }}
        >
          {open ? <ChevronDown className="size-4 shrink-0 text-slate-400" /> : <ChevronRight className="size-4 shrink-0 text-slate-400" />}
          <Badge tone={severity === "error" ? "red" : severity === "warning" ? "amber" : "slate"}>{severity}</Badge>
          <span className="truncate text-sm font-medium">{meta?.label ?? type}</span>
        </button>
        <span className="text-sm font-semibold tabular-nums">{count}</span>
        <NewTaskButton
          size="sm"
          variant="secondary"
          label="Task"
          canAssign={canAssign}
          currentUserId={userId}
          defaultCompanyId={companyId}
          prefill={{ title: `Fix ${count} × ${meta?.label ?? type} on ${websiteUrl.replace(/^https?:\/\//, "")}`, category: "SEO Audit", priority: severity === "error" ? "HIGH" : "MEDIUM", description: `${meta?.fix ?? ""}\n\nSee audit: /seo/audits/${auditId}` }}
        />
      </div>
      {open && (
        <div className="bg-slate-50/60 px-5 pb-4">
          {meta && <p className="mb-2 text-xs text-slate-600"><b>How to fix:</b> {meta.fix}</p>}
          {items === null ? (
            <p className="text-xs text-muted">Loading…</p>
          ) : (
            <>
              <ul className="space-y-1 text-xs">
                {items.map((i) => (
                  <li key={i.id} className="flex items-start gap-2 rounded bg-white px-2 py-1.5 ring-1 ring-line">
                    <a href={i.url} target="_blank" rel="noreferrer noopener" className="flex shrink-0 items-center gap-1 font-medium text-brand-700 hover:underline">
                      {i.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 80) || "/"} <ExternalLink className="size-3" />
                    </a>
                    {i.detail && <span className="min-w-0 break-all text-slate-500">{i.detail}</span>}
                  </li>
                ))}
              </ul>
              {items.length < count && (
                <button className="mt-2 text-xs font-medium text-brand-600 hover:underline" onClick={() => load(page + 1)}>
                  Show more ({count - items.length} remaining)
                </button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function ImportPagesButton({ auditId }: { auditId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api<{ created: number }>(`/api/v1/audits/${auditId}/import-pages`, { method: "POST" });
          toast("success", r.created ? `Added ${r.created} pages to the on-page inventory` : "All crawled pages are already in the inventory");
          router.refresh();
        } catch (e) {
          toast("error", (e as ClientApiError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <FilePlus2 className="size-4" /> Add crawled pages to inventory
    </Button>
  );
}

type Cmp = {
  older: { id: string; startedAt: string; score: number | null; pages: number };
  newer: { id: string; startedAt: string; score: number | null; pages: number };
  byType: { type: string; before: number; after: number }[];
  newIssues: { type: string; url: string }[];
  fixedIssues: { type: string; url: string }[];
};

export function ComparePanel({ auditId, others }: { auditId: string; others: { id: string; startedAt: string; score: number | null }[] }) {
  const [other, setOther] = useState(others[0]?.id ?? "");
  const [data, setData] = useState<Cmp | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (!others.length) return <p className="text-sm text-muted">Run another audit of this website to compare (weekly/monthly schedules do this automatically).</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={other} onChange={(e) => { setOther(e.target.value); setData(null); }} className="h-9 rounded-lg border border-line bg-white px-2 text-sm">
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {fmtDateTime(o.startedAt)} · score {o.score ?? "—"}
            </option>
          ))}
        </select>
        <Button
          variant="secondary"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setData(await api<Cmp>(`/api/v1/audits?compare=${auditId},${other}`));
            } catch (e) {
              toast("error", (e as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <GitCompare className="size-4" /> Compare
        </Button>
      </div>
      {data && (
        <div className="mt-4 space-y-4">
          <p className="text-sm">
            Score {data.older.score ?? "—"} → <b>{data.newer.score ?? "—"}</b> · pages {data.older.pages} → {data.newer.pages} ·{" "}
            <span className="text-emerald-700">{data.fixedIssues.length} fixed</span> · <span className="text-rose-700">{data.newIssues.length} new</span>
          </p>
          <table className="w-full text-sm">
            <thead className="text-[11px] uppercase text-muted">
              <tr>
                <th className="py-1 text-left">Issue</th>
                <th className="py-1 text-right">Before</th>
                <th className="py-1 text-right">After</th>
                <th className="py-1 text-right">Change</th>
              </tr>
            </thead>
            <tbody>
              {data.byType.map((r) => {
                const d = r.after - r.before;
                return (
                  <tr key={r.type} className="border-t border-line/70">
                    <td className="py-1.5">{ISSUE_TYPES[r.type]?.label ?? r.type}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.before}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.after}</td>
                    <td className={cn("py-1.5 text-right font-medium tabular-nums", d < 0 ? "text-emerald-600" : d > 0 ? "text-rose-600" : "text-slate-400")}>{d > 0 ? `+${d}` : d}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.newIssues.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-rose-700">New issues ({data.newIssues.length})</summary>
              <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto scrollbar-thin">
                {data.newIssues.map((i, n) => <li key={n}>{ISSUE_TYPES[i.type]?.label ?? i.type}: {i.url}</li>)}
              </ul>
            </details>
          )}
          {data.fixedIssues.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-emerald-700">Fixed issues ({data.fixedIssues.length})</summary>
              <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto scrollbar-thin">
                {data.fixedIssues.map((i, n) => <li key={n}>{ISSUE_TYPES[i.type]?.label ?? i.type}: {i.url}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
