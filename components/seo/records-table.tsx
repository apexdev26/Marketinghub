"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Camera, ExternalLink, LineChart as LineIcon, Minus, MoreHorizontal, Pencil, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, ClientApiError } from "@/lib/client-api";
import { Avatar, Badge, Button, Field, Input, Progress, SourceBadge, type Tone } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";
import { RESOURCES, type FieldDef, type ResourceKey } from "@/lib/seo/defs";
import { cn, fmtDate, fmtDateTime, humanize } from "@/lib/utils";
import { RecordFormModal, type RecordValues } from "./record-form";

/* eslint-disable @typescript-eslint/no-explicit-any */
const STATUS_TONE: Record<string, Tone> = {
  PROSPECT_IDENTIFIED: "slate", OUTREACH_PENDING: "slate", OUTREACH_SENT: "blue", NEGOTIATION: "amber", CONTENT_SUBMITTED: "violet", PUBLISHED: "indigo", VERIFIED: "green", REJECTED: "red", LOST: "red",
  RESEARCH_PENDING: "slate", APPROVED: "blue", ASSIGNED: "indigo", IN_PROGRESS: "blue", RANKING: "green", COMPLETED: "green",
  PENDING: "slate", SUBMITTED: "blue", LIVE: "green", NEEDS_UPDATE: "amber",
  NOT_STARTED: "slate", UNDER_REVIEW: "violet", REVISION_REQUIRED: "amber",
  DOFOLLOW: "green", NOFOLLOW: "slate", SPONSORED: "amber", UGC: "slate",
  LOW: "slate", MEDIUM: "blue", HIGH: "amber", URGENT: "red",
};

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shortUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

function Cell({ f, row }: { f: FieldDef; row: any }) {
  const v = row[f.key];
  switch (f.type) {
    case "url":
      return v ? (
        <a href={v} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-[260px] items-center gap-1 truncate text-brand-700 hover:underline" title={v}>
          <span className="truncate">{shortUrl(v)}</span>
          <ExternalLink className="size-3 shrink-0 opacity-60" />
        </a>
      ) : (
        <span className="text-slate-400">—</span>
      );
    case "select":
      return v ? <Badge tone={STATUS_TONE[v] ?? "slate"}>{/^[A-Z_]+$/.test(v) ? humanize(v) : v}</Badge> : <span className="text-slate-400">—</span>;
    case "user":
      return row.assignee ? (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Avatar name={row.assignee.fullName} src={row.assignee.avatarUrl} size={22} />
          <span className="text-xs">{row.assignee.fullName}</span>
        </span>
      ) : (
        <span className="text-xs text-slate-400">—</span>
      );
    case "site":
      return <span className="font-medium">{row.site?.domain ?? "—"}</span>;
    case "date":
      return <span className="whitespace-nowrap text-xs text-slate-600">{fmtDate(v)}</span>;
    case "money":
      return v == null ? <span className="text-slate-400">—</span> : <span className="tabular-nums">{Number(v).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</span>;
    case "bool":
      return v == null ? <span className="text-slate-400">—</span> : v ? <Badge tone="green">Yes</Badge> : <Badge tone="red">No</Badge>;
    case "int":
    case "number":
      if (f.key === "currentPosition") return <RankCell row={row} />;
      if (f.key === "trafficEstimate") return v == null ? <span className="text-slate-400">—</span> : <span className="tabular-nums" title="Estimate — not verified traffic">~{Number(v).toLocaleString()} <span className="text-[10px] text-amber-700">est.</span></span>;
      if (f.key === "authority") return v == null ? <span className="text-slate-400">—</span> : <span className="tabular-nums" title={row.authorityMetric ?? "Authority score (metric not specified)"}>{v}{row.authorityMetric && <span className="ml-1 text-[10px] text-muted">{row.authorityMetric.split(" ")[0]}</span>}</span>;
      return v == null ? <span className="text-slate-400">—</span> : <span className="tabular-nums">{Number(v).toLocaleString()}</span>;
    default:
      return v ? <span className="line-clamp-2 max-w-[240px]">{String(v)}</span> : <span className="text-slate-400">—</span>;
  }
}

function RankCell({ row }: { row: any }) {
  const cur = row.currentPosition;
  const prev = row.previousPosition;
  if (cur == null) return <span className="text-xs text-slate-400">{row.rankCheckedAt ? "Not in top 100" : "—"}</span>;
  const delta = prev == null ? null : prev - cur;
  return (
    <span className="flex items-center gap-1 whitespace-nowrap tabular-nums" title={`${row.rankSource === "API" ? "Live check" : "Manual entry"} · ${fmtDateTime(row.rankCheckedAt)}`}>
      <span className="font-semibold">{cur}</span>
      {delta != null && delta !== 0 && (
        <span className={cn("flex items-center text-[11px]", delta > 0 ? "text-emerald-600" : "text-rose-600")}>
          {delta > 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
          {Math.abs(delta)}
        </span>
      )}
      {delta === 0 && <Minus className="size-3 text-slate-400" />}
    </span>
  );
}

export function RecordsTable({ resource, rows, currentUserId, isMember, defaultCompanyId }: { resource: ResourceKey; rows: RecordValues[]; currentUserId: string; isMember: boolean; defaultCompanyId?: string }) {
  const def = RESOURCES[resource];
  const router = useRouter();
  const toast = useToast();
  const [edit, setEdit] = useState<RecordValues | null>(null);
  const [rankFor, setRankFor] = useState<RecordValues | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const cols = def.fields.filter((f) => f.list);
  // Selection only ever refers to visible rows: clear it when the page / filters change.
  const rowKey = rows.map((r) => r.id).join(",");
  useEffect(() => setSelected([]), [rowKey]);
  const bulkable = resource === "keywords" || resource === "backlinks";

  const run = async (label: string, url: string, body?: unknown, done?: (r: any) => string) => {
    setBusy(label);
    try {
      const r = await api(url, { method: "POST", body: body ?? {} });
      toast("success", done ? done(r) : `${label}: done`);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(null);
    }
  };
  const canEdit = (r: RecordValues) => !isMember || !def.hasAssignee || !r.assigneeId || r.assigneeId === currentUserId;

  return (
    <>
      {bulkable && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/60 px-4 py-2 text-sm">
          <span className="font-medium">{selected.length} selected</span>
          {resource === "keywords" && (
            <>
              <Button size="sm" variant="secondary" loading={busy === "metrics"} onClick={() => run("metrics", "/api/v1/seo/keywords/bulk/enrich", { ids: selected }, (r) => `Updated metrics for ${r.updated} of ${r.requested} keywords (DataForSEO)`)}>
                <RefreshCw className="size-3.5" /> Update volume / KD / CPC
              </Button>
              <Button size="sm" variant="secondary" loading={busy === "ranks"} onClick={() => run("ranks", "/api/v1/seo/keywords/bulk/check-ranks", { ids: selected.slice(0, 100) }, (r) => `Checked ${r.checked} rankings (live SERP)`)}>
                <LineIcon className="size-3.5" /> Check rankings
              </Button>
            </>
          )}
          {resource === "backlinks" && (
            <Button size="sm" variant="secondary" loading={busy === "verify"} onClick={() => run("verify", "/api/v1/seo/backlinks/bulk/verify", { ids: selected.slice(0, 50) }, (r) => `Checked ${r.checked} links — ${r.found} found live`)}>
              <ShieldCheck className="size-3.5" /> Verify links
            </Button>
          )}
          <button className="ml-auto text-xs text-muted hover:text-ink" onClick={() => setSelected([])}>
            Clear selection
          </button>
        </div>
      )}
      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr>
              {bulkable && (
                <th className="w-8 border-b border-line bg-slate-50/70 px-3">
                  <input type="checkbox" aria-label="Select all" className="accent-brand-600" checked={selected.length === rows.length && rows.length > 0} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} />
                </th>
              )}
              {def.scope === "company" && <th className="border-b border-line bg-slate-50/70 px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">Company</th>}
              {cols.map((c) => (
                <th key={c.key} className="whitespace-nowrap border-b border-line bg-slate-50/70 px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {c.label.replace(/ \(.*\)/, "")}
                </th>
              ))}
              {resource === "pages" && <th className="border-b border-line bg-slate-50/70 px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">Checklist</th>}
              <th className="border-b border-line bg-slate-50/70 px-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cn("hover:bg-slate-50/70", selected.includes(r.id) && "bg-brand-50/40")}>
                {bulkable && (
                  <td className="border-b border-line/70 px-3">
                    <input type="checkbox" aria-label="Select row" className="accent-brand-600" checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} />
                  </td>
                )}
                {def.scope === "company" && <td className="whitespace-nowrap border-b border-line/70 px-3 py-2.5 text-xs text-slate-600">{r.company?.name}</td>}
                {cols.map((c, i) => (
                  <td key={c.key} className="border-b border-line/70 px-3 py-2.5 align-middle">
                    {i === 0 && resource === "pages" ? (
                      <Link href={`/seo/pages/${r.id}`} className="block max-w-[320px] truncate font-medium text-ink hover:text-brand-600" title={r.url}>
                        {shortUrl(r.url)}
                      </Link>
                    ) : (
                      <Cell f={c} row={r} />
                    )}
                    {i === 0 && resource === "keywords" && r.source && r.searchVolume != null && (
                      <div className="mt-0.5">
                        <SourceBadge source={r.source} />
                      </div>
                    )}
                    {i === 0 && resource === "backlinks" && r.checkResult && (
                      <div className="mt-0.5 text-[11px] text-muted">
                        {r.checkResult === "LINK_FOUND" ? "✓ link found" : humanize(r.checkResult)} · {fmtDate(r.lastCheckedAt)}
                      </div>
                    )}
                  </td>
                ))}
                {resource === "pages" && (
                  <td className="w-32 border-b border-line/70 px-3">
                    <Progress value={r.checklist?.length ? (r.checklist.filter((c: any) => c.done).length / r.checklist.length) * 100 : 0} />
                    <span className="text-[11px] text-muted">
                      {r.checklist?.filter((c: any) => c.done).length ?? 0}/{r.checklist?.length ?? 0}
                    </span>
                  </td>
                )}
                <td className="relative border-b border-line/70 px-3 text-right">
                  <button className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Actions" onClick={() => setMenu(menu === r.id ? null : r.id)}>
                    <MoreHorizontal className="size-4" />
                  </button>
                  {menu === r.id && (
                    <div className="absolute right-3 top-9 z-20 w-48 rounded-lg border border-line bg-white p-1 text-left shadow-xl" onMouseLeave={() => setMenu(null)}>
                      {resource === "pages" && <MenuLink href={`/seo/pages/${r.id}`}>Open page workspace</MenuLink>}
                      {canEdit(r) && (
                        <MenuButton onClick={() => { setEdit(r); setMenu(null); }}>
                          <Pencil className="size-3.5" /> Edit
                        </MenuButton>
                      )}
                      {resource === "keywords" && (
                        <MenuButton onClick={() => { setRankFor(r); setMenu(null); }}>
                          <LineIcon className="size-3.5" /> Rank history / record rank
                        </MenuButton>
                      )}
                      {resource === "backlinks" && (
                        <>
                          <MenuButton onClick={() => { setMenu(null); run("verify", `/api/v1/seo/backlinks/${r.id}/verify`, {}, (x) => (x.check.found ? `Link found (${humanize(x.check.linkType)})` : `Link not found: ${humanize(x.check.result)}`)); }}>
                            <ShieldCheck className="size-3.5" /> Verify link now
                          </MenuButton>
                          <ScreenshotItem id={r.id} has={!!r.screenshotKey} onDone={() => { setMenu(null); router.refresh(); }} />
                        </>
                      )}
                      {resource === "guest-posts" && r.publishedUrl && (
                        <MenuButton onClick={() => { setMenu(null); run("verify", `/api/v1/seo/guest-posts/${r.id}/verify`, {}, (x) => (x.check.found ? "Backlink found in the article" : `Backlink not found: ${humanize(x.check.result)}`)); }}>
                          <ShieldCheck className="size-3.5" /> Verify backlink
                        </MenuButton>
                      )}
                      {!isMember && (
                        <ConfirmButton
                          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-rose-600 hover:bg-rose-50"
                          title={`Delete ${def.singular}?`}
                          message="This permanently deletes the record. This cannot be undone."
                          confirmLabel="Delete"
                          onConfirm={async () => {
                            try {
                              await api(`/api/v1/seo/${resource}/${r.id}`, { method: "DELETE" });
                              toast("success", "Deleted");
                              router.refresh();
                            } catch (e) {
                              toast("error", (e as ClientApiError).message);
                            }
                            setMenu(null);
                          }}
                        >
                          <Trash2 className="size-3.5" /> Delete
                        </ConfirmButton>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RecordFormModal resource={resource} open={!!edit} onClose={() => setEdit(null)} initial={edit ?? undefined} defaultCompanyId={defaultCompanyId} currentUserId={currentUserId} isMember={isMember} />
      {rankFor && <RankModal keyword={rankFor} onClose={() => setRankFor(null)} />}
    </>
  );
}

const MenuButton = ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) => (
  <button onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-50">
    {children}
  </button>
);
const MenuLink = ({ children, href }: { children: React.ReactNode; href: string }) => (
  <Link href={href} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-50">
    {children}
  </Link>
);

function ScreenshotItem({ id, has, onDone }: { id: string; has: boolean; onDone: () => void }) {
  const toast = useToast();
  return (
    <>
      {has && (
        <a href={`/api/v1/seo/backlinks/${id}/screenshot`} target="_blank" rel="noreferrer" className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-50">
          <Camera className="size-3.5" /> View screenshot
        </a>
      )}
      <label className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-50">
        <Camera className="size-3.5" /> {has ? "Replace screenshot" : "Upload screenshot"}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const fd = new FormData();
            fd.append("file", f);
            try {
              await api(`/api/v1/seo/backlinks/${id}/screenshot`, { form: fd });
              toast("success", "Screenshot saved");
              onDone();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            }
          }}
        />
      </label>
    </>
  );
}

function RankModal({ keyword, onClose }: { keyword: RecordValues; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [rows, setRows] = useState<{ date: string; position: number | null; source: string; provider: string | null; url: string | null }[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (rows === null) api<typeof rows>(`/api/v1/seo/keywords/${keyword.id}/rankings`).then(setRows);
  }, [rows, keyword.id]);
  return (
    <Modal open onClose={onClose} title={`Rankings: ${keyword.keyword}`} description={`${keyword.location || "Default location"} · best position ${keyword.bestPosition ?? "—"}`} size="lg">
      {rows && rows.length > 1 ? (
        <div className="h-56">
          <ResponsiveContainer>
            <LineChart data={rows.map((r) => ({ date: fmtDate(r.date), position: r.position }))} margin={{ left: -20, right: 8, top: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748b" }} />
              <YAxis reversed domain={[1, "dataMax"]} allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} />
              <Tooltip />
              <Line type="monotone" dataKey="position" stroke="#6366f1" strokeWidth={2} connectNulls dot />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="rounded-lg bg-slate-50 p-4 text-sm text-muted">{rows === null ? "Loading…" : rows.length === 1 ? "One data point so far — the chart appears after the next check." : "No ranking data yet. Record a manual check below, or select the keyword and run “Check rankings” (requires DataForSEO)."}</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-4 max-h-40 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm scrollbar-thin">
          {[...rows].reverse().map((r) => (
            <li key={r.date} className="flex items-center gap-3 px-3 py-1.5">
              <span className="w-24 text-xs text-muted">{fmtDate(r.date)}</span>
              <span className="w-24 font-medium">{r.position ?? "Not in top 100"}</span>
              <SourceBadge source={r.source as "API" | "MANUAL"} />
              <span className="truncate text-xs text-muted">{r.url}</span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-[110px_150px_1fr_auto] sm:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setBusy(true);
          try {
            await api(`/api/v1/seo/keywords/${keyword.id}/rankings`, { body: { position: fd.get("position") ? Number(fd.get("position")) : null, url: fd.get("url") || null, date: fd.get("date") || null } });
            toast("success", "Ranking recorded (manual)");
            setRows(null);
            router.refresh();
          } catch (err) {
            toast("error", (err as ClientApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Position" hint="Blank = not ranking">
          <Input name="position" type="number" min={1} max={1000} />
        </Field>
        <Field label="Date">
          <Input name="date" type="date" defaultValue={localToday()} max={localToday()} />
        </Field>
        <Field label="Ranking URL">
          <Input name="url" type="url" placeholder="https://" />
        </Field>
        <Button loading={busy}>Record</Button>
      </form>
    </Modal>
  );
}
