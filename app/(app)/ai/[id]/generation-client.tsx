"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, Send, Undo2 } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

function useRun() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      const r = await fn();
      toast("success", ok);
      router.refresh();
      return r ?? true;
    } catch (e) {
      toast("error", (e as ClientApiError).message);
      return null;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run, router };
}

export type GenPerms = { canEdit: boolean; canSubmit: boolean; canWithdraw: boolean; canReview: boolean; selfBlocked: boolean; canDelete: boolean };

export function DraftText({ id, text, editable }: { id: string; text: string; editable: boolean }) {
  const { busy, run } = useRun();
  const [value, setValue] = useState(text);
  if (!editable) return <div className="whitespace-pre-wrap break-words px-5 py-4 text-sm leading-relaxed text-slate-800">{text}</div>;
  return (
    <div className="p-4">
      <Textarea value={value} onChange={(e) => setValue(e.target.value)} rows={Math.min(30, Math.max(10, value.split("\n").length + 2))} className="font-[inherit] text-sm leading-relaxed" />
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="secondary" loading={busy === "save"} disabled={value.trim() === text.trim()} onClick={() => run("save", () => api(`/api/v1/ai/generations/${id}`, { method: "PATCH", body: { text: value } }), "Draft saved")}>
          Save edits
        </Button>
      </div>
    </div>
  );
}

export function Workflow({ id, perms, submittedAt }: { id: string; perms: GenPerms; submittedAt: string | null }) {
  const { busy, run, router } = useRun();
  const [rejectOpen, setRejectOpen] = useState(false);
  const act = (a: string, ok: string, body?: unknown) => run(a, () => api(`/api/v1/ai/generations/${id}/${a}`, { method: "POST", body }), ok);
  return (
    <div className="flex flex-wrap gap-2">
      {perms.canSubmit && <Button size="sm" loading={busy === "submit"} onClick={() => act("submit", "Sent for approval")}><Send className="size-3.5" /> Submit for approval</Button>}
      {perms.canWithdraw && <Button size="sm" variant="secondary" loading={busy === "withdraw"} onClick={() => act("withdraw", "Withdrawn")}><Undo2 className="size-3.5" /> Withdraw</Button>}
      {perms.canReview && (
        <>
          <Button size="sm" variant="success" loading={busy === "approve"} disabled={perms.selfBlocked} title={perms.selfBlocked ? "You created this draft — another manager needs to approve it" : undefined} onClick={() => act("approve", "Approved", { submittedAt })}>
            <CheckCircle2 className="size-3.5" /> Approve
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setRejectOpen(true)}>Request changes</Button>
        </>
      )}
      {perms.canDelete && (
        <ConfirmButton className="inline-flex h-8 items-center rounded-lg border border-line bg-white px-3 text-xs font-medium text-rose-600 hover:bg-rose-50" title="Delete this draft?" message="It will be removed permanently." confirmLabel="Delete" onConfirm={async () => { if (await run("delete", () => api(`/api/v1/ai/generations/${id}`, { method: "DELETE" }), "Draft deleted")) router.push("/ai"); }}>
          Delete
        </ConfirmButton>
      )}
      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title="Request changes" size="sm">
        <form onSubmit={async (e) => { e.preventDefault(); const note = new FormData(e.currentTarget).get("note"); if (await act("reject", "Sent back to the author", { note, submittedAt })) setRejectOpen(false); }} className="space-y-3">
          <Field label="What needs to change?" required><Textarea name="note" required /></Field>
          <div className="flex justify-end"><Button loading={busy === "reject"}>Send back</Button></div>
        </form>
      </Modal>
    </div>
  );
}

type Opt = { id: string; label: string };

/** Use an approved draft — every value comes from the approved text (the server re-checks it). */
export function ApplyPanel({ id, applies, items, variants, pages, defaultPageId, accounts, websites, projects, needsProject, approved }: { id: string; applies: string[]; items: string[]; variants: string[]; pages: Opt[]; defaultPageId?: string | null; accounts: Opt[]; websites: Opt[]; projects: Opt[]; needsProject: boolean; approved: boolean }) {
  const { busy, run, router } = useRun();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const apply = (kind: string, body: Record<string, unknown>, ok: string) => run(kind, () => api(`/api/v1/ai/generations/${id}/apply`, { body: { kind, ...body } }), ok);
  const toggle = (s: string) => setPicked((p) => { const n = new Set(p); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  if (!approved && !applies.includes("review_reply")) return <p className="px-5 py-4 text-sm text-muted">Once a manager approves this draft you can use it here{applies.includes("task") ? " (e.g. turn it into a task)" : ""}.</p>;
  return (
    <div className="space-y-5 p-5 text-sm">
      {(applies.includes("page_title") || applies.includes("page_meta")) && (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); await apply(applies.includes("page_title") ? "page_title" : "page_meta", { pageId: fd.get("pageId"), value: fd.get("value") }, "Page updated"); }}>
          <p className="font-medium">Set on the page's {applies.includes("page_title") ? "title" : "meta description"}</p>
          {items.map((it) => <label key={it} className="flex items-start gap-2"><input type="radio" name="value" value={it} required className="mt-1" /> <span>{it} <span className="text-[11px] text-muted">({it.length} chars)</span></span></label>)}
          <Select name="pageId" defaultValue={defaultPageId ?? ""} required><option value="">Choose the inventory page…</option>{pages.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>
          <Button size="sm" loading={!!busy}>Apply to page</Button>
        </form>
      )}
      {applies.includes("social_post") && (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); const r = (await apply("social_post", { accountId: fd.get("accountId"), value: fd.get("value") }, "Draft post created in the Content Calendar")) as { appliedTo?: string } | null; if (r?.appliedTo) router.push(`/social/posts/${r.appliedTo.split(":")[1]}`); }}>
          <p className="font-medium">Create a social post draft (it still goes through the calendar's approval)</p>
          {variants.map((v, i) => <label key={i} className="flex items-start gap-2"><input type="radio" name="value" value={v} required className="mt-1" /> <span className="whitespace-pre-wrap">{v}</span></label>)}
          <Select name="accountId" required defaultValue=""><option value="">Choose the account…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select>
          <Button size="sm" loading={!!busy}>Create post draft</Button>
        </form>
      )}
      {(applies.includes("aeo_prompts") || applies.includes("keywords")) && items.length > 0 && (
        <div className="space-y-2">
          <p className="font-medium">{applies.includes("aeo_prompts") ? "Track these questions in AEO" : "Add these keywords to Keywords"}</p>
          {items.map((it) => <label key={it} className="flex items-start gap-2"><input type="checkbox" checked={picked.has(it)} onChange={() => toggle(it)} className="mt-1" /> <span>{it}</span></label>)}
          <div className="flex flex-wrap gap-2">
            {websites.length > 1 && <Select id="ws" className="w-auto" defaultValue={websites[0]?.id}>{websites.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}</Select>}
            <Button size="sm" disabled={!picked.size} loading={!!busy} onClick={async () => { const ws = (document.getElementById("ws") as HTMLSelectElement | null)?.value ?? websites[0]?.id ?? null; if (await apply(applies.includes("aeo_prompts") ? "aeo_prompts" : "keywords", { values: [...picked], websiteId: ws }, applies.includes("aeo_prompts") ? "Questions added to AEO tracking" : "Keywords added")) setPicked(new Set()); }}>
              Add {picked.size || ""} selected
            </Button>
          </div>
        </div>
      )}
      {applies.includes("review_reply") && (
        <div className="space-y-2">
          <p className="font-medium">Use as the reply draft for this review (managers approve it in the Reviews inbox before it goes to Google)</p>
          <Button size="sm" loading={!!busy} onClick={() => apply("review_reply", {}, "Saved as the review's reply draft")}>Use as reply draft</Button>
        </div>
      )}
      {applies.includes("task") && approved && (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); const r = (await apply("task", { title: fd.get("title"), projectId: fd.get("projectId") || null }, "Task created")) as { appliedTo?: string } | null; if (r?.appliedTo) router.push(`/tasks/${r.appliedTo.split(":")[1]}`); }}>
          <p className="font-medium">Turn into a task (the draft becomes the task description)</p>
          <Input name="title" placeholder="Task title" maxLength={200} />
          {(needsProject || projects.length > 0) && <Select name="projectId" required={needsProject} defaultValue=""><option value="">{needsProject ? "Choose your project…" : "No project"}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>}
          <Button size="sm" variant="secondary" loading={!!busy}>Create task</Button>
        </form>
      )}
    </div>
  );
}
