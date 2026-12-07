"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";

export type AccountOpt = { id: string; name: string; platform: string; companyId: string; companyName: string; connected: boolean };
export type UserOpt = { id: string; fullName: string; companyIds: string[] | "all" };

/** <input type="datetime-local"> value (browser-local) ↔ ISO with offset. */
export const toLocalInput = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

export function PostFields({ accounts, users, value, canAssign }: { accounts: AccountOpt[]; users: UserOpt[]; value?: { accountId?: string; title?: string | null; caption?: string | null; hashtags?: string[]; link?: string | null; scheduledAt?: string | null; assigneeId?: string | null }; canAssign: boolean; meId: string }) {
  const [accountId, setAccountId] = useState(value?.accountId ?? accounts[0]?.id ?? "");
  const [caption, setCaption] = useState(value?.caption ?? "");
  const acc = accounts.find((a) => a.id === accountId);
  const assignable = users.filter((u) => u.companyIds === "all" || (acc && u.companyIds.includes(acc.companyId)));
  return (
    <div className="space-y-3">
      <Field label="Account" required>
        <Select name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.companyName} — {a.name} ({a.platform.toLowerCase()}{a.connected ? "" : ", manual publishing"})
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Working title" hint="Internal only — not published">
        <Input name="title" defaultValue={value?.title ?? ""} maxLength={200} placeholder="e.g. Black Friday teaser #1" />
      </Field>
      <Field label="Caption" hint={`${caption.length.toLocaleString()} characters`}>
        <Textarea name="caption" value={caption} onChange={(e) => setCaption(e.target.value)} rows={6} maxLength={63000} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hashtags" hint="Separated by spaces or commas">
          <Input name="hashtags" defaultValue={(value?.hashtags ?? []).map((h) => `#${h}`).join(" ")} placeholder="#dentist #smile" />
        </Field>
        <Field label="Link">
          <Input name="link" type="url" defaultValue={value?.link ?? ""} placeholder="https://" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Publish at" hint={acc?.connected ? "Published automatically once approved" : "A reminder date — publish by hand, then record it"}>
          <Input name="scheduledAt" type="datetime-local" defaultValue={toLocalInput(value?.scheduledAt)} />
        </Field>
        <Field label="Assigned to">
          {canAssign ? (
            <Select name="assigneeId" defaultValue={value?.assigneeId ?? ""}>
              <option value="">Unassigned</option>
              {assignable.map((u) => (
                <option key={u.id} value={u.id}>{u.fullName}</option>
              ))}
            </Select>
          ) : (
            <Input disabled value="You" readOnly />
          )}
        </Field>
      </div>
    </div>
  );
}

export function readPostForm(form: HTMLFormElement) {
  const fd = new FormData(form);
  const s = (k: string) => String(fd.get(k) ?? "");
  return {
    accountId: s("accountId"),
    title: s("title") || null,
    caption: s("caption") || null,
    hashtags: s("hashtags").split(/[\s,]+/).map((h) => h.replace(/^#+/, "")).filter(Boolean),
    link: s("link") || null,
    scheduledAt: fromLocalInput(s("scheduledAt")),
    assigneeId: fd.has("assigneeId") ? s("assigneeId") || null : undefined, // members can't change the assignee
  };
}

export function NewPostButton({ accounts, users, canAssign, meId, defaultAccountId, defaultDate }: { accounts: AccountOpt[]; users: UserOpt[]; canAssign: boolean; meId: string; defaultAccountId?: string; defaultDate?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!accounts.length) return null;
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-3.5" /> New post
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="New social post" description="Saved as a draft. Add images or a video on the next screen, then submit it for manager approval." size="lg">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await api<{ id: string }>("/api/v1/social/posts", { body: readPostForm(e.currentTarget) });
              toast("success", "Draft saved");
              router.push(`/social/posts/${r.id}`);
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <PostFields accounts={accounts} users={users} canAssign={canAssign} meId={meId} value={{ accountId: defaultAccountId, scheduledAt: defaultDate }} />
          <div className="mt-4 flex justify-end">
            <Button loading={busy}>Save draft</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
