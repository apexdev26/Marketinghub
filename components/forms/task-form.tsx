"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/ui/client";
import { ApiForm } from "./api-form";
import { PRIORITIES, TASK_CATEGORIES } from "@/lib/validation";
import { humanize, toInputDate } from "@/lib/utils";

type Lookup = {
  companies: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  members: { id: string; fullName: string; role: string; designation: string | null }[];
};

export type TaskFormValues = {
  id?: string;
  companyId?: string;
  projectId?: string | null;
  title?: string;
  description?: string | null;
  category?: string | null;
  priority?: string;
  assigneeId?: string | null;
  reviewerId?: string | null;
  startDate?: Date | string | null;
  dueDate?: Date | string | null;
  estimatedHours?: number | null;
  sourceType?: string | null;
  sourceId?: string | null;
  // Labels for the current references, so editing never silently drops a value missing from the lookup lists.
  project?: { name: string } | null;
  assignee?: { fullName: string } | null;
  reviewer?: { fullName: string } | null;
};

/** Options list that always contains the current value (e.g. archived project, admin reviewer, list still loading). */
function withCurrent(options: { id: string; label: string }[], currentId?: string | null, currentLabel?: string) {
  if (!currentId || options.some((o) => o.id === currentId)) return options;
  return [{ id: currentId, label: currentLabel ?? "Current selection" }, ...options];
}

export function TaskFormModal({ open, onClose, initial, canAssign, currentUserId, onSaved }: { open: boolean; onClose: () => void; initial?: TaskFormValues; canAssign: boolean; currentUserId: string; onSaved?: (r: unknown) => void }) {
  const editing = !!initial?.id;
  const [companyId, setCompanyId] = useState(initial?.companyId ?? "");
  const [lookup, setLookup] = useState<Lookup>({ companies: [], projects: [], members: [] });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api<Lookup>(`/api/v1/lookup${companyId ? `?companyId=${companyId}` : ""}`)
      .then(setLookup)
      .finally(() => setLoading(false));
  }, [open, companyId]);

  useEffect(() => {
    if (open) setCompanyId(initial?.companyId ?? "");
  }, [open, initial?.companyId]);

  // In edit mode the current project/assignee/reviewer always stays selectable, even before the lookup loads.
  const cur = editing ? initial : undefined;
  const projectOpts = withCurrent(lookup.projects.map((p) => ({ id: p.id, label: p.name })), cur?.projectId, cur?.project?.name);
  const assigneeOpts = withCurrent(
    lookup.members.map((m) => ({ id: m.id, label: `${m.fullName}${m.designation ? ` — ${m.designation}` : ""}` })),
    cur?.assigneeId,
    cur?.assignee?.fullName,
  );
  const reviewerOpts = withCurrent(
    lookup.members.filter((m) => m.role !== "MEMBER").map((m) => ({ id: m.id, label: m.fullName })),
    cur?.reviewerId,
    cur?.reviewer?.fullName,
  );
  const listKey = `${companyId}-${loading ? "loading" : "ready"}`;

  return (
    <Modal open={open} onClose={onClose} title={editing ? "Edit task" : "New task"} description={editing ? undefined : "Create and assign a marketing task."} size="lg">
      <ApiForm
        key={`${initial?.id ?? "new"}-${open}`}
        url={editing ? `/api/v1/tasks/${initial!.id}` : "/api/v1/tasks"}
        method={editing ? "PATCH" : "POST"}
        successMessage={editing ? "Task updated" : "Task created"}
        transform={(d) => (editing ? { ...d, companyId: undefined } : d)}
        onSuccess={(r) => {
          onClose();
          onSaved?.(r);
        }}
        footer={(busy) => (
          <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              {editing ? "Save changes" : "Create task"}
            </Button>
          </div>
        )}
      >
        {!editing && initial?.sourceType && (
          <>
            <input type="hidden" name="sourceType" value={initial.sourceType} />
            <input type="hidden" name="sourceId" value={initial.sourceId ?? ""} />
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" required className="sm:col-span-2">
            <Input name="title" defaultValue={initial?.title} placeholder="e.g. Optimise meta descriptions for service pages" maxLength={200} required />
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
          </Field>
          <Field label="Project">
            <Select name="projectId" defaultValue={initial?.projectId ?? ""} disabled={!companyId} key={`p-${listKey}`}>
              <option value="">{companyId ? "No project" : "Select a company first"}</option>
              {projectOpts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Category">
            <Select name="category" defaultValue={initial?.category ?? ""}>
              <option value="">—</option>
              {TASK_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Priority">
            <Select name="priority" defaultValue={initial?.priority ?? "MEDIUM"}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {humanize(p)}
                </option>
              ))}
            </Select>
          </Field>
          {canAssign ? (
            <>
              <Field label="Assigned to">
                <Select name="assigneeId" defaultValue={initial?.assigneeId ?? ""} disabled={!companyId} key={`a-${listKey}`}>
                  <option value="">Unassigned</option>
                  {assigneeOpts.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reviewer" hint="Defaults to the company manager">
                <Select name="reviewerId" defaultValue={initial?.reviewerId ?? ""} disabled={!companyId} key={`r-${listKey}`}>
                  <option value="">Company manager</option>
                  {reviewerOpts.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : (
            <input type="hidden" name="assigneeId" value={currentUserId} />
          )}
          <Field label="Start date">
            <Input type="date" name="startDate" defaultValue={toInputDate(initial?.startDate)} />
          </Field>
          <Field label="Deadline">
            <Input type="date" name="dueDate" defaultValue={toInputDate(initial?.dueDate)} />
          </Field>
          <Field label="Estimated hours">
            <Input type="number" name="estimatedHours" min={0} step={0.25} defaultValue={initial?.estimatedHours ?? ""} />
          </Field>
          <Field label="Description" className="sm:col-span-2">
            <Textarea name="description" rows={5} defaultValue={initial?.description ?? ""} placeholder="Scope, acceptance criteria, links…" />
          </Field>
        </div>
      </ApiForm>
    </Modal>
  );
}

export function NewTaskButton({ canAssign, currentUserId, defaultCompanyId, autoOpen, label = "New task", prefill, variant = "primary", size = "md" }: { canAssign: boolean; currentUserId: string; defaultCompanyId?: string; autoOpen?: boolean; label?: string; prefill?: Omit<TaskFormValues, "id">; variant?: "primary" | "secondary"; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(!!autoOpen);
  return (
    <>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>{label}</Button>
      <TaskFormModal open={open} onClose={() => setOpen(false)} canAssign={canAssign} currentUserId={currentUserId} initial={{ ...prefill, companyId: defaultCompanyId ?? prefill?.companyId }} />
    </>
  );
}
