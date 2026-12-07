"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, Link2, Search, Unplug } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Field, Textarea } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";

type Item = { kind: "page" | "adaccount" | "instagram"; externalId: string; label: string; detail: string; linked: boolean; linkable: boolean; note?: string };

const PRODUCTS: [string, string][] = [
  ["pages", "Facebook Pages (insights & publishing)"],
  ["ads", "Meta Ads (Marketing API, read-only)"],
];

export function MetaConnectForm({ companyId, configured }: { companyId: string; configured: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [products, setProducts] = useState<string[]>(["pages", "ads"]);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = (p: string) => setProducts((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
  const ok = configured && products.length > 0;
  return (
    <div className="flex flex-wrap items-center gap-4">
      {PRODUCTS.map(([k, l]) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-brand-600" checked={products.includes(k)} onChange={() => toggle(k)} /> {l}
        </label>
      ))}
      <a
        href={ok ? `/api/v1/oauth/meta/start?companyId=${companyId}&products=${products.join(",")}` : undefined}
        aria-disabled={!ok}
        className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-medium text-white shadow-sm ${ok ? "bg-[#1877F2] hover:bg-[#166fe5]" : "pointer-events-none bg-slate-300"}`}
      >
        <Link2 className="size-4" /> Continue with Facebook
      </a>
      <Button variant="secondary" size="sm" disabled={!ok} onClick={() => setTokenOpen(true)}>
        <KeyRound className="size-3.5" /> Use a system-user token
      </Button>
      <Modal open={tokenOpen} onClose={() => setTokenOpen(false)} title="Connect with a system-user token" description="Business Manager → Business settings → System users → Generate token (select this app and the pages_*, read_insights, ads_read permissions). System-user tokens don't expire. The token is verified with Meta and stored encrypted.">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const token = String(new FormData(e.currentTarget).get("token") ?? "");
            setBusy(true);
            try {
              const r = await api<{ connected: string[]; missing: string[]; name: string | null }>("/api/v1/meta/token", { body: { companyId, products, token } });
              toast(r.connected.length ? "success" : "error", r.connected.length ? `Connected ${r.name ?? "Meta"}${r.missing.length ? ` — missing permissions for: ${r.missing.join(", ")}` : ""}` : `The token lacks the required permissions for: ${r.missing.join(", ")}`);
              setTokenOpen(false);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Access token" required>
            <Textarea name="token" required minLength={20} autoComplete="off" spellCheck={false} className="font-mono text-xs" />
          </Field>
          <div className="flex justify-end">
            <Button loading={busy}>Verify & connect</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function MetaDiscoverButton({ integrationId, label }: { integrationId: string; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    setItems(null);
    setError("");
    try {
      setItems(await api<Item[]>(`/api/v1/meta/connections/${integrationId}/discover`));
    } catch (e) {
      setError((e as ClientApiError).message);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => { setOpen(true); load(); }}>
        <Search className="size-3.5" /> Find {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Available ${label}`} description="Everything this Meta login can access, across its Business Portfolios. Link the ones that belong to this company." size="lg">
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {!items && !error && <p className="text-sm text-muted">Loading from Meta…</p>}
        {items?.length === 0 && <p className="text-sm text-muted">This login can't access any {label}. Ask the client to add it to the page / ad account (or the Business Portfolio).</p>}
        <ul className="divide-y divide-line">
          {items?.map((it) => (
            <li key={`${it.kind}:${it.externalId}`} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {it.label} {it.kind === "instagram" && <Badge tone="violet">Instagram</Badge>}
                </p>
                <p className="truncate text-xs text-muted">{it.detail}</p>
                {it.note && <p className="text-xs text-amber-700">{it.note}</p>}
              </div>
              {it.linked ? (
                <Badge tone="green">Linked</Badge>
              ) : it.linkable ? (
                <Button
                  size="sm"
                  loading={busy === it.externalId}
                  onClick={async () => {
                    setBusy(it.externalId);
                    try {
                      await api(`/api/v1/meta/connections/${integrationId}/link`, { body: { externalId: it.externalId } });
                      toast("success", `Linked ${it.label} — first sync started (up to 90 days of history)`);
                      await load();
                      router.refresh();
                    } catch (err) {
                      toast("error", (err as ClientApiError).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  Link
                </Button>
              ) : (
                <Badge>Coming later</Badge>
              )}
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}

export function MetaDisconnectButton({ integrationId, label }: { integrationId: string; label: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
      title={`Disconnect ${label}?`}
      message="MarketingHub's access is revoked at Meta (unless the same login still backs another connection) and the token is deleted. Linked pages / ad accounts stop syncing and scheduled posts can't publish; history is kept."
      confirmLabel="Disconnect"
      onConfirm={async () => {
        await api(`/api/v1/meta/connections/${integrationId}/disconnect`, { method: "POST" });
        router.refresh();
      }}
    >
      <Unplug className="size-3.5" /> Disconnect
    </ConfirmButton>
  );
}
