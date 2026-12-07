"use client";

import { useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { Modal, MultiSelect } from "@/components/ui/client";
import { ApiForm } from "./api-form";
import { toInputDate } from "@/lib/utils";

export type UserValues = {
  id?: string;
  fullName?: string;
  email?: string;
  role?: string;
  phone?: string | null;
  designation?: string | null;
  department?: string | null;
  reportingManagerId?: string | null;
  reportingManager?: { id: string; fullName: string } | null;
  joiningDate?: Date | string | null;
  avatarUrl?: string | null;
  isActive?: boolean;
  companyIds?: string[];
};

export function UserFormButton({ initial, companies, managers, label, variant = "primary", isSelf }: { initial?: UserValues; companies: { id: string; name: string }[]; managers: { id: string; fullName: string }[]; label: string; variant?: "primary" | "secondary"; isSelf?: boolean }) {
  const [open, setOpen] = useState(false);
  const editing = !!initial?.id;
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={editing ? "Edit user" : "Add team member"} description={editing ? undefined : "Leave password empty to email an invitation link instead."} size="lg">
        <ApiForm
          key={String(open)}
          url={editing ? `/api/v1/users/${initial!.id}` : "/api/v1/users"}
          method={editing ? "PATCH" : "POST"}
          successMessage={editing ? "User updated" : "User created"}
          onSuccess={() => setOpen(false)}
          footer={(busy) => (
            <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={busy}>{editing ? "Save changes" : "Create user"}</Button>
            </div>
          )}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required>
              <Input name="fullName" defaultValue={initial?.fullName} required />
            </Field>
            <Field label="Email" required>
              <Input name="email" type="email" defaultValue={initial?.email} required />
            </Field>
            <Field label="Role" required>
              <Select name="role" defaultValue={initial?.role ?? "MEMBER"} disabled={isSelf}>
                <option value="MEMBER">Team Member (Level 3)</option>
                <option value="MANAGER">Manager / Team Leader (Level 2)</option>
                <option value="SUPER_ADMIN">Super Admin (Level 1)</option>
              </Select>
              {isSelf && <input type="hidden" name="role" value={initial?.role} />}
            </Field>
            <Field label="Reporting manager">
              <Select name="reportingManagerId" defaultValue={initial?.reportingManagerId ?? ""}>
                <option value="">—</option>
                {/* keep the current manager selectable even if they're no longer an active manager */}
                {initial?.reportingManager && !managers.some((m) => m.id === initial.reportingManager!.id) && (
                  <option value={initial.reportingManager.id}>{initial.reportingManager.fullName}</option>
                )}
                {managers.filter((m) => m.id !== initial?.id).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Designation">
              <Input name="designation" defaultValue={initial?.designation ?? ""} placeholder="SEO Executive" />
            </Field>
            <Field label="Department">
              <Input name="department" defaultValue={initial?.department ?? ""} placeholder="SEO, Social, Paid Media…" />
            </Field>
            <Field label="Phone">
              <Input name="phone" defaultValue={initial?.phone ?? ""} />
            </Field>
            <Field label="Joining date">
              <Input name="joiningDate" type="date" defaultValue={toInputDate(initial?.joiningDate)} />
            </Field>
            <Field label="Profile photo URL" className="sm:col-span-2">
              <Input name="avatarUrl" type="url" defaultValue={initial?.avatarUrl ?? ""} placeholder="https://…" />
            </Field>
            <Field label={editing ? "Set new password (optional)" : "Initial password (optional)"} hint="10+ chars, upper & lower case and a number" className="sm:col-span-2">
              <Input name="password" type="password" autoComplete="new-password" />
            </Field>
            {editing && !isSelf && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="isActive" defaultChecked={initial?.isActive ?? true} className="size-4 accent-brand-600" />
                Active (inactive users cannot sign in)
              </label>
            )}
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-xs font-medium text-slate-700">Assigned companies</p>
              <MultiSelect name="companyIds" defaultValue={initial?.companyIds ?? []} options={companies.map((c) => ({ value: c.id, label: c.name }))} placeholder="Search companies…" />
            </div>
          </div>
        </ApiForm>
      </Modal>
    </>
  );
}
