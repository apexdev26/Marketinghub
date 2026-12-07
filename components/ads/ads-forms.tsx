"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, Trash2, Wallet } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

export function AddAdAccount({ companies, defaultCompanyId }: { companies: { id: string; name: string }[]; defaultCompanyId?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-3.5" /> Manual ad account
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a manual ad account" description="For accounts without API access. Import campaign-day rows by CSV — they are labelled “Manual entry”." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setBusy(true);
            try {
              const r = await api<{ id: string }>("/api/v1/ads/accounts", { body: { companyId: fd.get("companyId"), platform: fd.get("platform"), name: fd.get("name"), currency: fd.get("currency") } });
              toast("success", "Ad account added");
              setOpen(false);
              router.push(`/ads?accountId=${r.id}`);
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
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Platform" required>
            <Select name="platform">
              <option value="META">Meta (Facebook / Instagram) Ads</option>
              <option value="GOOGLE">Google Ads</option>
            </Select>
          </Field>
          <Field label="Account name" required>
            <Input name="name" required minLength={2} />
          </Field>
          <Field label="Currency" required hint="3-letter code, as billed by the platform">
            <Input name="currency" required defaultValue="USD" maxLength={3} pattern="[A-Za-z]{3}" />
          </Field>
          <div className="flex justify-end">
            <Button loading={busy}>Add account</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function BudgetEditor({ accountId, currency, value }: { accountId: string; currency: string; value: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Wallet className="size-3.5" /> {value == null ? "Set monthly budget" : "Edit budget"}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Monthly budget" description="The client's agreed monthly ad budget. Managers get an alert at 80% and 100% of it, and when spend is on pace to exceed it by more than 10%." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const raw = String(new FormData(e.currentTarget).get("budget") ?? "");
            setBusy(true);
            try {
              await api(`/api/v1/ads/accounts/${accountId}`, { method: "PATCH", body: { monthlyBudget: raw === "" ? null : Number(raw) } });
              toast("success", "Budget saved");
              setOpen(false);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label={`Budget per month (${currency})`} hint="Leave empty to remove">
            <Input name="budget" type="number" min={0} step="0.01" defaultValue={value ?? ""} />
          </Field>
          <div className="flex justify-end">
            <Button loading={busy}>Save</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function DeleteAdAccount({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
      title={`Remove ${name}?`}
      message="The account and all campaigns and metrics stored for it are removed from MarketingHub. Nothing changes on the ad platform."
      confirmLabel="Remove"
      onConfirm={async () => {
        await api(`/api/v1/ads/accounts/${id}`, { method: "DELETE" });
        router.push("/ads");
        router.refresh();
      }}
    >
      <Trash2 className="size-3.5" /> Remove
    </ConfirmButton>
  );
}
