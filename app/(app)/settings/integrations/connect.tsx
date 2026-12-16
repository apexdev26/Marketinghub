"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "@/lib/client-api";
import { Button, Field, Input, Select } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";
import { ApiForm } from "@/components/forms/api-form";
import type { ProviderDef } from "@/lib/integrations/registry";
import { presetByKey } from "@/lib/integrations/mail-presets";

export function ConnectButton({ provider, companies, defaultCompanyId }: { provider: ProviderDef; companies: { id: string; name: string }[]; defaultCompanyId?: string }) {
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState<string | undefined>();
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Configure
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Configure ${provider.name}`} description={provider.auth === "oauth2" ? "Save account identifiers now. The Google/Meta OAuth consent flow is enabled when this provider's sync ships." : "Values are encrypted at rest. Leave a secret blank to keep the stored value."}>
        <ApiForm
          key={String(open)}
          url="/api/v1/integrations"
          successMessage="Credentials saved securely"
          onSuccess={() => setOpen(false)}
          transform={(d) => {
            const { companyId, label, ...values } = d;
            return { provider: provider.key, companyId, label, values };
          }}
          footer={(busy) => (
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={busy}>Save</Button>
            </div>
          )}
        >
          <div className="space-y-4">
            {provider.scope === "company" && (
              <Field label="Company" required>
                <Select name="companyId" defaultValue={defaultCompanyId ?? ""} required>
                  <option value="">Select company…</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {provider.fields.map((f) =>
              f.options ? (
                <Field key={f.key} label={f.label} required={!f.optional} hint={provider.key === "smtp" ? hint : undefined}>
                  <Select
                    name={f.key}
                    defaultValue=""
                    onChange={(e) => {
                      const p = presetByKey(e.target.value);
                      setHint(p?.hint);
                      if (!p) return;
                      const form = e.currentTarget.form;
                      const set = (n: string, v: string) => { const el = form?.elements.namedItem(n) as HTMLInputElement | null; if (el && v) el.value = v; };
                      set("host", p.host);
                      set("port", p.port);
                    }}
                  >
                    <option value="">Choose…</option>
                    {f.options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field key={f.key} label={f.label} required={!f.optional}>
                  <Input name={f.key} type={f.secret ? "password" : "text"} placeholder={f.placeholder} autoComplete="off" />
                </Field>
              ),
            )}
          </div>
        </ApiForm>
      </Modal>
    </>
  );
}

export function RemoveConnection({ id }: { id: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
      title="Remove connection?"
      message="Stored credentials for this connection will be deleted."
      confirmLabel="Remove"
      onConfirm={async () => {
        await api(`/api/v1/integrations/${id}`, { method: "DELETE" });
        router.refresh();
      }}
    >
      <Trash2 className="size-3.5" />
    </ConfirmButton>
  );
}

/** Send a test email (SMTP) or a test message (Slack) with the saved settings. */
export function TestConnection({ id, kind }: { id: string; kind: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="text-xs font-medium text-brand-600 hover:underline disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api<{ sentTo?: string }>(`/api/v1/integrations/${id}?action=test`, { body: {} });
          toast("success", kind === "smtp" ? `Test email sent to ${r.sentTo}` : "Test message posted to Slack");
        } catch (e) {
          toast("error", (e as Error).message);
        } finally {
          setBusy(false);
          router.refresh();
        }
      }}
    >
      {busy ? "Sending…" : "Send test"}
    </button>
  );
}
