"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Modal, MultiSelect } from "@/components/ui/client";
import { ApiForm } from "./api-form";
import { PROJECT_STATUSES } from "@/lib/validation";
import { humanize, toInputDate } from "@/lib/utils";

export type ProjectValues = {
  id?: string;
  companyId?: string;
  websiteId?: string | null;
  name?: string;
  objectives?: string | null;
  targetKeywords?: string[];
  targetLocations?: string[];
  startDate?: Date | string | null;
  deadline?: Date | string | null;
  budget?: number | string | null;
  currency?: string;
  status?: string;
  performanceTargets?: string | null;
  assigneeIds?: string[];
};

type Lookup = { companies: { id: string; name: string }[]; websites: { id: string; name: string; url: string }[]; members: { id: string; fullName: string; role: string; designation: string | null }[] };

export function ProjectFormButton({ initial, label, variant = "primary", size = "md" }: { initial?: ProjectValues; label: string; variant?: "primary" | "secondary"; size?: "sm" | "md" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [companyId, setCompanyId] = useState(initial?.companyId ?? "");
  const [lookup, setLookup] = useState<Lookup>({ companies: [], websites: [], members: [] });
  const editing = !!initial?.id;

  // Re-sync with the current page context (e.g. top-bar company changed) every time the modal opens.
  useEffect(() => {
    if (open) setCompanyId(initial?.companyId ?? "");
  }, [open, initial?.companyId]);

  useEffect(() => {
    if (open) api<Lookup>(`/api/v1/lookup${companyId ? `?companyId=${companyId}` : ""}`).then(setLookup);
  }, [open, companyId]);

  return (
    <>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={editing ? "Edit project" : "New project"} size="lg">
        <ApiForm
          key={String(open)}
          url={editing ? `/api/v1/projects/${initial!.id}` : "/api/v1/projects"}
          method={editing ? "PATCH" : "POST"}
          successMessage={editing ? "Project updated" : "Project created"}
          onSuccess={(r) => {
            setOpen(false);
            if (!editing) router.push(`/projects/${(r as { id: string }).id}`);
          }}
          footer={(busy) => (
            <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={busy}>{editing ? "Save changes" : "Create project"}</Button>
            </div>
          )}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project name" required className="sm:col-span-2">
              <Input name="name" defaultValue={initial?.name} required placeholder="e.g. Local SEO — Q1 growth sprint" />
            </Field>
            <Field label="Company" required>
              <Select name="companyId" value={companyId} onChange={(e) => setCompanyId(e.target.value)} disabled={editing} required>
                <option value="">Select company…</option>
                {lookup.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              {editing && <input type="hidden" name="companyId" value={companyId} />}
            </Field>
            <Field label="Website">
              <Select name="websiteId" defaultValue={initial?.websiteId ?? ""} key={`w-${lookup.websites.length}`} disabled={!companyId}>
                <option value="">—</option>
                {lookup.websites.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.url.replace(/^https?:\/\//, "")})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status">
              <Select name="status" defaultValue={initial?.status ?? "PLANNING"}>
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanize(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-[1fr_90px] gap-2">
              <Field label="Budget (optional)">
                <Input name="budget" type="number" min={0} step="0.01" defaultValue={initial?.budget ?? ""} />
              </Field>
              <Field label="Currency">
                <Input name="currency" defaultValue={initial?.currency ?? "USD"} maxLength={3} />
              </Field>
            </div>
            <Field label="Start date">
              <Input type="date" name="startDate" defaultValue={toInputDate(initial?.startDate)} />
            </Field>
            <Field label="Deadline">
              <Input type="date" name="deadline" defaultValue={toInputDate(initial?.deadline)} />
            </Field>
            <Field label="Target keywords" hint="Comma separated" className="sm:col-span-2">
              <Input name="targetKeywords" defaultValue={initial?.targetKeywords?.join(", ") ?? ""} />
            </Field>
            <Field label="Target locations" hint="Comma separated" className="sm:col-span-2">
              <Input name="targetLocations" defaultValue={initial?.targetLocations?.join(", ") ?? ""} />
            </Field>
            <Field label="Objectives" className="sm:col-span-2">
              <Textarea name="objectives" rows={3} defaultValue={initial?.objectives ?? ""} />
            </Field>
            <Field label="Performance targets" className="sm:col-span-2">
              <Textarea name="performanceTargets" rows={2} defaultValue={initial?.performanceTargets ?? ""} placeholder="e.g. +25% organic sessions, 40 new referring domains" />
            </Field>
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-xs font-medium text-slate-700">Assigned employees</p>
              {companyId ? (
                <MultiSelect name="assigneeIds" defaultValue={initial?.assigneeIds ?? []} options={lookup.members.filter((m) => m.role !== "SUPER_ADMIN").map((m) => ({ value: m.id, label: m.fullName, hint: m.designation ?? undefined }))} placeholder="Search company team…" />
              ) : (
                <p className="text-xs text-muted">Select a company to choose its team members.</p>
              )}
            </div>
          </div>
        </ApiForm>
      </Modal>
    </>
  );
}
