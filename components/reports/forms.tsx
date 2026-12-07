"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileBarChart, FileSpreadsheet, Mail, Pause, Play, Plus, Sparkles, Trash2 } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

export type Options = {
  companies: { id: string; name: string }[];
  websites: { id: string; name: string; companyId: string }[];
  projects: { id: string; name: string; companyId: string }[];
  users: { id: string; name: string }[];
  campaigns: string[];
  categories: { key: string; label: string; sections: string[] }[];
  sections: { key: string; label: string }[];
  canAll: boolean;
  canOthers: boolean;
  meId: string;
};

function useRun() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string | ((r: any) => string)) => {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) toast("success", typeof ok === "string" ? ok : ok(r));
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

/** Scope + category + sections fields shared by the report builder and the schedule form. */
function ScopeFields({ o, defaults }: { o: Options; defaults?: { scopeType?: string; companyId?: string; type?: string } }) {
  const [scopeType, setScopeType] = useState(defaults?.scopeType ?? "company");
  const [companyId, setCompanyId] = useState(defaults?.companyId ?? o.companies[0]?.id ?? "");
  const [type, setType] = useState(defaults?.type ?? "complete");
  const [custom, setCustom] = useState(false);
  const cat = o.categories.find((c) => c.key === type);
  const needsCompany = !["all", "employee"].includes(scopeType);
  return (
    <>
      <Field label="Report on">
        <Select name="scopeType" value={scopeType} onChange={(e) => setScopeType(e.target.value)}>
          <option value="company">A company</option>
          <option value="website">A website</option>
          <option value="project">A project</option>
          <option value="campaign">An SEO campaign</option>
          <option value="employee">An employee</option>
          {o.canAll && <option value="all">All companies</option>}
        </Select>
      </Field>
      {(needsCompany || scopeType === "employee") && (
        <Field label={scopeType === "employee" ? "Company (optional)" : "Company"}>
          <Select name="companyId" value={companyId} onChange={(e) => setCompanyId(e.target.value)} required={needsCompany}>
            {scopeType === "employee" && <option value="">All my companies</option>}
            {o.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
      )}
      {scopeType === "website" && <Field label="Website"><Select name="scopeId" required>{o.websites.filter((w) => w.companyId === companyId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>}
      {scopeType === "project" && <Field label="Project"><Select name="scopeId" required>{o.projects.filter((p) => p.companyId === companyId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
      {scopeType === "campaign" && <Field label="Campaign type"><Select name="scopeId" required>{o.campaigns.map((c) => <option key={c} value={c}>{c}</option>)}</Select></Field>}
      {scopeType === "employee" && (
        <Field label="Employee">
          <Select name="scopeId" defaultValue={o.meId}>{(o.canOthers ? o.users : o.users.filter((u) => u.id === o.meId)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
        </Field>
      )}
      <Field label="Report type" className="sm:col-span-2">
        <Select name="type" value={type} onChange={(e) => setType(e.target.value)}>{o.categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
      </Field>
      <details className="sm:col-span-2" open={custom} onToggle={(e) => setCustom((e.target as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer text-xs font-medium text-brand-700">Choose sections ({cat?.sections.length ?? 0} by default)</summary>
        <div className="mt-2 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
          {o.sections.map((s) => <label key={`${type}-${s.key}`} className="flex items-center gap-1.5"><input type="checkbox" name="sections" value={s.key} defaultChecked={cat?.sections.includes(s.key)} /> {s.label}</label>)}
        </div>
      </details>
    </>
  );
}

const pickSections = (fd: FormData, o: Options) => {
  const chosen = fd.getAll("sections").map(String);
  const def = o.categories.find((c) => c.key === fd.get("type"))?.sections ?? [];
  // Unchanged defaults → let the server use the category's sections.
  return chosen.length && (chosen.length !== def.length || chosen.some((c) => !def.includes(c))) ? chosen : undefined;
};

export function ReportBuilder({ o, defaultCompanyId }: { o: Options; defaultCompanyId?: string }) {
  const { busy, run, router } = useRun();
  const [period, setPeriod] = useState("MONTHLY");
  return (
    <form
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const r = (await run("gen", () => api<{ id: string }>("/api/v1/reports", { body: { scopeType: fd.get("scopeType"), companyId: fd.get("companyId") || null, scopeId: fd.get("scopeId") || null, type: fd.get("type"), periodKind: fd.get("periodKind"), from: fd.get("from") || null, to: fd.get("to") || null, sections: pickSections(fd, o) } }))) as { id: string } | null;
        if (r) router.push(`/reports/${r.id}`);
      }}
    >
      <ScopeFields o={o} defaults={{ companyId: defaultCompanyId }} />
      <Field label="Period">
        <Select name="periodKind" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="DAILY">Yesterday</option>
          <option value="WEEKLY">Last week</option>
          <option value="MONTHLY">Last month</option>
          <option value="QUARTERLY">Last quarter</option>
          <option value="YEARLY">Last year</option>
          <option value="CUSTOM">Custom range</option>
        </Select>
      </Field>
      {period === "CUSTOM" && (
        <>
          <Field label="From"><Input name="from" type="date" required /></Field>
          <Field label="To"><Input name="to" type="date" required /></Field>
        </>
      )}
      <div className="flex items-end justify-end sm:col-span-2 lg:col-span-4">
        <Button loading={busy === "gen"}><FileBarChart className="size-4" /> Generate report</Button>
      </div>
    </form>
  );
}

export function SummaryButton({ reportId, providers }: { reportId: string; providers: { key: string; name: string }[] }) {
  const { busy, run, router } = useRun();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <select id="sum-provider" className="h-8 rounded-lg border border-line px-2 text-xs" defaultValue="">
        <option value="">Default AI</option>
        {providers.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
      </select>
      <Button size="sm" variant="secondary" loading={busy === "sum"} onClick={async () => { const provider = (document.getElementById("sum-provider") as HTMLSelectElement).value || null; const r = (await run("sum", () => api<{ id: string }>(`/api/v1/reports/${reportId}?action=summary`, { body: { provider } }), "AI summary drafted — a manager approves it before it's used")) as { id: string } | null; if (r) router.push(`/ai/${r.id}`); }}>
        <Sparkles className="size-3.5" /> Draft AI executive summary
      </Button>
    </span>
  );
}

/** Create a Google Sheet with the report in the company's connected Google account, then open it. */
export function SheetsButton({ reportId }: { reportId: string }) {
  const { busy, run } = useRun();
  return (
    <Button size="sm" variant="secondary" loading={busy === "sheets"} onClick={async () => {
      const r = (await run("sheets", () => api<{ url: string }>(`/api/v1/reports/${reportId}?action=sheets`, { body: {} }), "Google Sheet created")) as { url: string } | null;
      if (r?.url) window.open(r.url, "_blank", "noopener,noreferrer");
    }}>
      <FileSpreadsheet className="size-3.5" /> Google Sheets
    </Button>
  );
}

export function SendReport({ reportId, pendingSummary, defaultRecipients }: { reportId: string; pendingSummary: boolean; defaultRecipients: string[] }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Mail className="size-3.5" /> Email report</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Email this report" description="Each recipient gets their own email with the chosen attachments." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const ok = await run("send", () => api(`/api/v1/reports/${reportId}?action=send`, { body: { recipients: String(fd.get("recipients") ?? "").split(/[\s,;]+/).filter(Boolean), formats: fd.getAll("formats").map(String), waitForSummary: fd.get("wait") === "on" } }), (r: { queued?: boolean; sent?: number }) => (r.queued ? "Queued — it will be sent once the AI summary is approved" : `Sent to ${r.sent} recipient(s)`));
            if (ok) setOpen(false);
          }}
        >
          <Field label="Recipients" hint="Comma or line separated"><Textarea name="recipients" required rows={3} defaultValue={defaultRecipients.join(", ")} /></Field>
          <fieldset className="flex gap-4 text-sm"><legend className="mb-1 text-xs font-medium text-slate-700">Attach</legend>{["pdf", "xlsx", "csv"].map((f) => <label key={f} className="flex items-center gap-1.5"><input type="checkbox" name="formats" value={f} defaultChecked={f === "pdf"} /> {f.toUpperCase()}</label>)}</fieldset>
          {pendingSummary && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="wait" defaultChecked className="mt-1" /> Wait for the AI summary to be approved, then send it with the summary</label>}
          <div className="flex justify-end"><Button loading={busy === "send"}>Send</Button></div>
        </form>
      </Modal>
    </>
  );
}

export function DeleteReport({ id }: { id: string }) {
  const { run, router } = useRun();
  return (
    <ConfirmButton className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-xs font-medium text-rose-600 hover:bg-rose-50" title="Delete this report?" message="The stored snapshot is removed. Schedules aren't affected." confirmLabel="Delete" onConfirm={async () => { if (await run("del", () => api(`/api/v1/reports/${id}`, { method: "DELETE" }), "Report deleted")) router.push("/reports"); }}>
      <Trash2 className="size-3.5" /> Delete
    </ConfirmButton>
  );
}

export function NewSchedule({ o }: { o: Options }) {
  const { busy, run } = useRun();
  const [open, setOpen] = useState(false);
  const [freq, setFreq] = useState("MONTHLY");
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Plus className="size-3.5" /> New schedule</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Schedule a report" description="Runs after each period ends (e.g. monthly reports on the 1st at 06:00 UTC) and emails the recipients." size="lg">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const ok = await run("create", () => api("/api/v1/report-schedules", { body: { name: fd.get("name"), scopeType: fd.get("scopeType"), companyId: fd.get("companyId") || null, scopeId: fd.get("scopeId") || null, type: fd.get("type"), frequency: fd.get("frequency"), intervalDays: fd.get("intervalDays") || null, sections: pickSections(fd, o), recipients: String(fd.get("recipients") ?? "").split(/[\s,;]+/).filter(Boolean), formats: fd.getAll("formats").map(String), aiSummary: fd.get("aiSummary") === "on" } }), "Schedule created");
            if (ok) setOpen(false);
          }}
        >
          <Field label="Name" className="sm:col-span-2"><Input name="name" required minLength={2} placeholder="Monthly client report" /></Field>
          <ScopeFields o={o} />
          <Field label="Frequency">
            <Select name="frequency" value={freq} onChange={(e) => setFreq(e.target.value)}>
              <option value="WEEKLY">Weekly (Mondays, previous week)</option>
              <option value="MONTHLY">Monthly (1st, previous month)</option>
              <option value="QUARTERLY">Quarterly</option>
              <option value="YEARLY">Yearly</option>
              <option value="CUSTOM">Every N days</option>
            </Select>
          </Field>
          {freq === "CUSTOM" && <Field label="Every (days)"><Input name="intervalDays" type="number" min={1} max={366} defaultValue={14} required /></Field>}
          <Field label="Recipients" className="sm:col-span-2" hint="Comma or line separated"><Textarea name="recipients" required rows={2} /></Field>
          <fieldset className="flex gap-4 text-sm"><legend className="mb-1 text-xs font-medium text-slate-700">Attach</legend>{["pdf", "xlsx", "csv"].map((f) => <label key={f} className="flex items-center gap-1.5"><input type="checkbox" name="formats" value={f} defaultChecked={f === "pdf"} /> {f.toUpperCase()}</label>)}</fieldset>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="aiSummary" className="mt-1" /> Include an AI executive summary (the email waits until a manager approves it)</label>
          <div className="flex justify-end sm:col-span-2"><Button loading={busy === "create"}>Create schedule</Button></div>
        </form>
      </Modal>
    </>
  );
}

export function ScheduleActions({ id, active }: { id: string; active: boolean }) {
  const { busy, run } = useRun();
  return (
    <span className="flex flex-wrap justify-end gap-1.5">
      <Button size="sm" variant="secondary" loading={busy === "run"} onClick={() => run("run", () => api(`/api/v1/report-schedules/${id}?action=run`, { body: {} }), (r: { result: string }) => `Run complete — ${r.result}`)}><Play className="size-3.5" /> Run now</Button>
      <Button size="sm" variant="ghost" loading={busy === "toggle"} onClick={() => run("toggle", () => api(`/api/v1/report-schedules/${id}`, { method: "PATCH", body: { isActive: !active } }), active ? "Paused" : "Resumed")}>{active ? <><Pause className="size-3.5" /> Pause</> : <><Play className="size-3.5" /> Resume</>}</Button>
      <ConfirmButton className="inline-flex h-8 items-center rounded-lg px-2 text-xs text-rose-600 hover:bg-rose-50" title="Delete this schedule?" message="Reports already generated are kept." confirmLabel="Delete" onConfirm={async () => { await run("del", () => api(`/api/v1/report-schedules/${id}`, { method: "DELETE" }), "Schedule deleted"); }}>
        <Trash2 className="size-3.5" />
      </ConfirmButton>
    </span>
  );
}
