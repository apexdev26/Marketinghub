"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { useToast } from "@/components/ui/client";

type Task = { key: string; assistant: string; label: string; help: string; required: string[]; optional: string[] };
type Opt = { id: string; label: string };

const LABELS: Record<string, string> = { pageId: "Page (from the SEO inventory)", url: "Page URL", websiteId: "Website", competitorId: "Competitor", promptId: "AEO question", reviewId: "Review", topic: "Topic / subject", keyword: "Target keyword", text: "Text to rewrite", audience: "Audience", tone: "Tone / goal", platform: "Platform", days: "Period (days)", count: "How many options" };

export function AssistantForm({ companyId, assistants, tasks, providers, options, initialTask, initialInputs }: { companyId: string; assistants: { key: string; label: string; help: string }[]; tasks: Task[]; providers: { key: string; name: string; model: string }[]; options: { pages: Opt[]; websites: Opt[]; competitors: Opt[]; prompts: Opt[] }; initialTask?: string; initialInputs?: Record<string, string> }) {
  const router = useRouter();
  const toast = useToast();
  const start = tasks.find((t) => t.key === initialTask) ?? tasks[0];
  const [assistant, setAssistant] = useState(start.assistant);
  const [taskKey, setTaskKey] = useState(start.key);
  const [busy, setBusy] = useState(false);
  const task = tasks.find((t) => t.key === taskKey)!;
  const fields = useMemo(() => [...task.required, ...task.optional], [task]);
  const select = (f: string, list: Opt[], v?: string) => (
    <Select name={f} defaultValue={v ?? ""} required={task.required.includes(f)}>
      <option value="">{task.required.includes(f) ? "Choose…" : "—"}</option>
      {list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </Select>
  );
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {assistants.map((a) => (
          <button key={a.key} type="button" onClick={() => { setAssistant(a.key); setTaskKey(tasks.find((t) => t.assistant === a.key)!.key); }} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${assistant === a.key ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-slate-600 hover:bg-slate-50"}`} title={a.help}>
            {a.label}
          </button>
        ))}
      </div>
      <form
        key={taskKey}
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const inputs = Object.fromEntries(fields.map((f) => [f, String(fd.get(f) ?? "")]).filter(([, v]) => v));
          setBusy(true);
          try {
            const r = await api<{ id: string }>("/api/v1/ai/generations", { body: { companyId, task: taskKey, provider: fd.get("provider") || null, inputs } });
            router.push(`/ai/${r.id}`);
          } catch (err) {
            toast("error", (err as ClientApiError).message);
            setBusy(false);
          }
        }}
      >
        <Field label="Task" className="sm:col-span-2" hint={task.help}>
          <Select value={taskKey} onChange={(e) => setTaskKey(e.target.value)}>
            {tasks.filter((t) => t.assistant === assistant).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </Select>
        </Field>
        {fields.map((f) => (
          <Field key={f} label={LABELS[f] ?? f} required={task.required.includes(f)} className={f === "text" ? "sm:col-span-2" : undefined}>
            {f === "pageId" ? select(f, options.pages, initialInputs?.[f])
              : f === "websiteId" ? select(f, options.websites, initialInputs?.[f])
              : f === "competitorId" ? select(f, options.competitors, initialInputs?.[f])
              : f === "promptId" ? select(f, options.prompts, initialInputs?.[f])
              : f === "text" ? <Textarea name={f} required={task.required.includes(f)} rows={8} maxLength={12000} defaultValue={initialInputs?.[f]} />
              : f === "days" ? (
                <Select name={f} defaultValue={initialInputs?.[f] ?? "30"}>
                  <option value="7">Last 7 days</option><option value="28">Last 28 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
                </Select>
              ) : f === "platform" ? (
                <Select name={f} defaultValue={initialInputs?.[f] ?? ""}>
                  <option value="">Default</option>{["Facebook", "Instagram", "LinkedIn", "X", "YouTube", "Google Ads", "Meta Ads"].map((p) => <option key={p} value={p}>{p}</option>)}
                </Select>
              ) : <Input name={f} type={f === "url" ? "url" : f === "count" ? "number" : "text"} min={f === "count" ? 1 : undefined} max={f === "count" ? 20 : undefined} required={task.required.includes(f)} placeholder={f === "url" ? "https://" : undefined} defaultValue={initialInputs?.[f]} />}
          </Field>
        ))}
        <Field label="AI provider" hint="Keys stay on the server">
          <Select name="provider" defaultValue="">
            <option value="">Default ({providers[0]?.name ?? "none configured"})</option>
            {providers.map((p) => <option key={p.key} value={p.key}>{p.name} · {p.model}</option>)}
          </Select>
        </Field>
        <div className="flex items-end justify-end sm:col-span-2">
          <Button loading={busy} disabled={!providers.length}>
            <Sparkles className="size-4" /> Generate draft
          </Button>
        </div>
      </form>
    </div>
  );
}
