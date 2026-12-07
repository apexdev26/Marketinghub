"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

export function AddSocialAccount({ companies, defaultCompanyId }: { companies: { id: string; name: string }[]; defaultCompanyId?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-3.5" /> Manual account
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a manual social account" description="For accounts without API access (LinkedIn, X, YouTube, Instagram for now, or a page not yet connected). Posts are planned and approved here and published by hand; numbers you enter are labelled “Manual entry”." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setBusy(true);
            try {
              const r = await api<{ id: string }>("/api/v1/social/accounts", { body: { companyId: fd.get("companyId"), platform: fd.get("platform"), name: fd.get("name"), url: fd.get("url") || null } });
              toast("success", "Account added");
              setOpen(false);
              router.push(`/social?accountId=${r.id}`);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Company" required>
            <Select name="companyId" defaultValue={defaultCompanyId} required>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Platform" required>
            <Select name="platform" defaultValue="INSTAGRAM">
              {["FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "YOUTUBE"].map((p) => (
                <option key={p} value={p}>{p === "X" ? "X (Twitter)" : p[0] + p.slice(1).toLowerCase()}</option>
              ))}
            </Select>
          </Field>
          <Field label="Account name" required>
            <Input name="name" required minLength={2} placeholder="@brand" />
          </Field>
          <Field label="Profile URL">
            <Input name="url" type="url" placeholder="https://" />
          </Field>
          <div className="flex justify-end">
            <Button loading={busy}>Add account</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function DeleteSocialAccount({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
      title={`Remove ${name}?`}
      message="This removes the account with all its posts, media and metrics from MarketingHub. Nothing is deleted on the social platform."
      confirmLabel="Remove"
      onConfirm={async () => {
        await api(`/api/v1/social/accounts/${id}`, { method: "DELETE" });
        router.push("/social");
        router.refresh();
      }}
    >
      <Trash2 className="size-3.5" /> Remove
    </ConfirmButton>
  );
}
