"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ExternalLink, Trash2 } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Field, Input } from "@/components/ui";
import { ConfirmButton, Modal, MultiSelect, useToast } from "@/components/ui/client";
import { ApiForm } from "@/components/forms/api-form";

export function AddWebsiteButton({ companyId }: { companyId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Add website
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add website" size="sm">
        <ApiForm
          key={String(open)}
          url={`/api/v1/companies/${companyId}/websites`}
          successMessage="Website added"
          onSuccess={() => setOpen(false)}
          footer={(busy) => (
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={busy}>Add website</Button>
            </div>
          )}
        >
          <div className="space-y-4">
            <Field label="Name" required>
              <Input name="name" required placeholder="Main site" />
            </Field>
            <Field label="URL" required>
              <Input name="url" type="url" required placeholder="https://example.com" />
            </Field>
            <Field label="CMS / platform">
              <Input name="cms" placeholder="WordPress, Shopify, Webflow…" />
            </Field>
          </div>
        </ApiForm>
      </Modal>
    </>
  );
}

export function WebsiteRow({ w, canManage }: { w: { id: string; name: string; url: string; cms: string | null; isActive: boolean }; canManage: boolean }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{w.name}</p>
        <a href={w.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 truncate text-xs text-brand-600 hover:underline">
          {w.url} <ExternalLink className="size-3" />
        </a>
      </div>
      {w.cms && <Badge>{w.cms}</Badge>}
      <Badge tone={w.isActive ? "green" : "slate"}>{w.isActive ? "Active" : "Inactive"}</Badge>
      {canManage && (
        <ConfirmButton
          className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
          title="Remove website?"
          message={`${w.url} will be removed. Projects linked to it keep existing but lose the website link.`}
          confirmLabel="Remove"
          onConfirm={async () => {
            try {
              await api(`/api/v1/websites/${w.id}`, { method: "DELETE" });
              toast("success", "Website removed");
              router.refresh();
            } catch (e) {
              toast("error", (e as ClientApiError).message);
            }
          }}
        >
          <Trash2 className="size-4" />
        </ConfirmButton>
      )}
    </li>
  );
}

export function TeamEditor({ companyId, users, memberIds }: { companyId: string; users: { id: string; fullName: string; role: string; designation: string | null }[]; memberIds: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Manage team
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Company team" description="Members can see this company. Removing someone also removes their project assignments here.">
        <ApiForm
          key={String(open)}
          url={`/api/v1/companies/${companyId}/members`}
          method="PUT"
          successMessage="Team updated"
          onSuccess={() => setOpen(false)}
          footer={(busy) => (
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={busy}>Save team</Button>
            </div>
          )}
        >
          <MultiSelect
            name="userIds"
            defaultValue={memberIds}
            options={users.map((u) => ({ value: u.id, label: u.fullName, hint: u.designation ?? (u.role === "MANAGER" ? "Manager" : undefined) }))}
            placeholder="Search people…"
          />
        </ApiForm>
      </Modal>
    </>
  );
}

export function ArchiveCompanyButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <ConfirmButton
      className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-rose-600 hover:bg-rose-50"
      title={`Archive ${name}?`}
      message="The company and all its projects and tasks will be hidden from everyone. Data is retained in the database and can be restored by an administrator."
      confirmLabel="Archive company"
      onConfirm={async () => {
        await api(`/api/v1/companies/${id}`, { method: "DELETE" });
        toast("success", "Company archived");
        router.push("/companies");
      }}
    >
      <Trash2 className="size-4" /> Archive
    </ConfirmButton>
  );
}
