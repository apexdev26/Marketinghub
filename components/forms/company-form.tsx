"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/ui/client";
import { ApiForm } from "./api-form";

export type CompanyValues = {
  id?: string;
  name?: string;
  logoUrl?: string | null;
  businessCategory?: string | null;
  website?: string | null;
  address?: string | null;
  primaryContact?: string | null;
  email?: string | null;
  phone?: string | null;
  targetCountry?: string | null;
  targetLocations?: string[];
  marketingObjectives?: string | null;
  managerId?: string | null;
};

export function CompanyFormButton({ initial, managers, canSetManager, label, variant = "primary" }: { initial?: CompanyValues; managers: { id: string; fullName: string }[]; canSetManager: boolean; label: string; variant?: "primary" | "secondary" }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const editing = !!initial?.id;
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={editing ? "Edit company" : "New company"} size="lg">
        <ApiForm
          key={String(open)}
          url={editing ? `/api/v1/companies/${initial!.id}` : "/api/v1/companies"}
          method={editing ? "PATCH" : "POST"}
          successMessage={editing ? "Company updated" : "Company created"}
          transform={(d) => (canSetManager ? d : { ...d, managerId: undefined })}
          onSuccess={(r) => {
            setOpen(false);
            if (!editing) router.push(`/companies/${(r as { id: string }).id}`);
          }}
          footer={(busy) => (
            <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={busy}>{editing ? "Save changes" : "Create company"}</Button>
            </div>
          )}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company name" required>
              <Input name="name" defaultValue={initial?.name} required />
            </Field>
            <Field label="Business category">
              <Input name="businessCategory" defaultValue={initial?.businessCategory ?? ""} placeholder="e.g. Dental clinic, SaaS, Real estate" />
            </Field>
            <Field label="Company website">
              <Input name="website" type="url" defaultValue={initial?.website ?? ""} placeholder="https://" />
            </Field>
            <Field label="Logo URL">
              <Input name="logoUrl" type="url" defaultValue={initial?.logoUrl ?? ""} placeholder="https://…/logo.png" />
            </Field>
            <Field label="Primary contact">
              <Input name="primaryContact" defaultValue={initial?.primaryContact ?? ""} />
            </Field>
            <Field label="Email">
              <Input name="email" type="email" defaultValue={initial?.email ?? ""} />
            </Field>
            <Field label="Phone">
              <Input name="phone" defaultValue={initial?.phone ?? ""} />
            </Field>
            <Field label="Target country">
              <Input name="targetCountry" defaultValue={initial?.targetCountry ?? ""} />
            </Field>
            <Field label="Target locations" hint="Comma separated" className="sm:col-span-2">
              <Input name="targetLocations" defaultValue={initial?.targetLocations?.join(", ") ?? ""} placeholder="London, Manchester, Birmingham" />
            </Field>
            <Field label="Business address" className="sm:col-span-2">
              <Input name="address" defaultValue={initial?.address ?? ""} />
            </Field>
            {canSetManager && (
              <Field label="Assigned manager">
                <Select name="managerId" defaultValue={initial?.managerId ?? ""}>
                  <option value="">— None —</option>
                  {managers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Marketing objectives" className="sm:col-span-2">
              <Textarea name="marketingObjectives" rows={3} defaultValue={initial?.marketingObjectives ?? ""} placeholder="Grow organic leads by 30%, rank top-3 for core services…" />
            </Field>
          </div>
        </ApiForm>
      </Modal>
    </>
  );
}
