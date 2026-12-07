"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";

type Engine = { key: string; label: string; manual: boolean };

function useRun() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: (r: any) => string) => {
    setBusy(true);
    try {
      const r = await fn();
      toast("success", ok(r));
      router.refresh();
      return r ?? true;
    } catch (e) {
      toast("error", (e as ClientApiError).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

export function AddQuestions({ companyId, engines, topics }: { companyId: string; engines: Engine[]; topics: string[] }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Plus className="size-3.5" /> Add questions</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Track questions in AI answer engines" description="Questions your customers ask ChatGPT, Gemini, Perplexity, Claude, Copilot or Google's AI answers.">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => api("/api/v1/aeo/prompts", { body: { companyId, prompts: String(fd.get("prompts")), topic: fd.get("topic") || null, platforms: fd.getAll("platforms"), location: fd.get("location") || null } }), (x: { created: number; skipped: number }) => `${x.created} question(s) added${x.skipped ? `, ${x.skipped} already tracked` : ""}`);
            if (r) setOpen(false);
          }}
        >
          <Field label="Questions" required hint="One per line"><Textarea name="prompts" required rows={6} placeholder={"best dentist in Leeds for implants\nhow much does invisalign cost in the UK"} /></Field>
          <Field label="Topic" hint="Groups questions for topic authority"><Input name="topic" list="aeo-topics" maxLength={100} /><datalist id="aeo-topics">{topics.map((t) => <option key={t} value={t} />)}</datalist></Field>
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-slate-700">Engines (none ticked = all configured engines)</legend>
            <div className="grid grid-cols-2 gap-1 text-sm">{engines.map((e) => <label key={e.key} className="flex items-center gap-1.5"><input type="checkbox" name="platforms" value={e.key} /> {e.label}{e.manual && <span className="text-[10px] text-muted">(manual)</span>}</label>)}</div>
          </fieldset>
          <Field label="Location for Google AI Overviews / AI Mode" hint="DataForSEO location name, e.g. United Kingdom (empty = United States)"><Input name="location" maxLength={120} /></Field>
          <div className="flex justify-end"><Button loading={busy}>Add</Button></div>
        </form>
      </Modal>
    </>
  );
}

export function CheckNow({ promptId, label = "Check now" }: { promptId: string; label?: string }) {
  const { busy, run } = useRun();
  return (
    <Button size="sm" variant="secondary" loading={busy} onClick={() => run(() => api(`/api/v1/aeo/prompts/${promptId}?action=check`, { body: {} }), (r: { results: { platform: string; error?: string }[] }) => `${r.results.filter((x) => !x.error).length} engine(s) checked${r.results.some((x) => x.error) ? ` · ${r.results.filter((x) => x.error).length} failed` : ""}`)}>
      <RefreshCw className="size-3.5" /> {label}
    </Button>
  );
}

export function ManualResult({ promptId, engines }: { promptId: string; engines: Engine[] }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus className="size-3.5" /> Record a result</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Record an AI answer manually" description="Paste what the engine answered (e.g. in Microsoft Copilot). Mentions and citations are detected from the text; saved as manual entry.">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const m = fd.get("mentioned");
            const r = await run(() => api(`/api/v1/aeo/prompts/${promptId}?action=result`, { body: { platform: fd.get("platform"), answer: fd.get("answer") || null, citationUrls: String(fd.get("urls") ?? ""), checkedAt: fd.get("checkedAt") || null, brandMentioned: m === "yes" ? true : m === "no" ? false : null } }), () => "Result recorded");
            if (r) setOpen(false);
          }}
        >
          <Field label="Engine" required><Select name="platform">{engines.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}</Select></Field>
          <Field label="Seen on"><Input name="checkedAt" type="date" /></Field>
          <Field label="Answer text" className="sm:col-span-2" hint="Paste the full answer for exact detection"><Textarea name="answer" rows={7} maxLength={20000} /></Field>
          <Field label="Cited links" className="sm:col-span-2" hint="One per line or comma separated"><Textarea name="urls" rows={3} /></Field>
          <Field label="Brand mentioned? (only if no text pasted)"><Select name="mentioned" defaultValue=""><option value="">Detect from text</option><option value="yes">Yes</option><option value="no">No</option></Select></Field>
          <div className="flex items-end justify-end"><Button loading={busy}>Save</Button></div>
        </form>
      </Modal>
    </>
  );
}

export function BrandTerms({ companyId, terms }: { companyId: string; terms: string[] }) {
  const { busy, run } = useRun();
  return (
    <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("terms"); run(() => api("/api/v1/aeo/brand", { body: { companyId, brandTerms: String(v ?? "") } }), () => "Brand terms saved"); }}>
      <Field label="Extra brand names to detect" hint="Comma separated — the company name and website domains are always detected" className="flex-1"><Input name="terms" defaultValue={terms.join(", ")} placeholder="e.g. Smile Clinic, SmileCo" /></Field>
      <Button size="sm" variant="secondary" loading={busy}>Save</Button>
    </form>
  );
}

export function AddIdea({ companyId, question }: { companyId: string; question: string }) {
  const { busy, run } = useRun();
  return <Button size="sm" variant="secondary" loading={busy} onClick={() => run(() => api("/api/v1/aeo/prompts", { body: { companyId, prompts: [question] } }), () => "Question added")}>Track</Button>;
}

export function PromptActive({ id, active }: { id: string; active: boolean }) {
  const { busy, run } = useRun();
  return <Button size="sm" variant="ghost" loading={busy} onClick={() => run(() => api(`/api/v1/aeo/prompts/${id}`, { method: "PATCH", body: { isActive: !active } }), () => (active ? "Paused" : "Resumed"))}>{active ? "Pause" : "Resume"}</Button>;
}
