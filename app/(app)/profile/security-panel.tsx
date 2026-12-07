"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Laptop, ShieldCheck, ShieldOff } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";
import { fmtDateTime } from "@/lib/utils";

type Session = { id: string; userAgent: string | null; ip: string | null; createdAt: string; lastSeenAt: string; current: boolean };
export type SecurityState = { twoFactor: { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }; sessions: Session[] };

const URL_ = "/api/v1/me/security";

function device(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : /node|undici|curl/i.test(ua) ? "API client" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <div>
      <p className="mb-2 text-sm text-slate-700">Save these recovery codes somewhere safe (a password manager is ideal). Each one signs you in once if you lose your phone. <strong>They won&apos;t be shown again.</strong></p>
      <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-50 p-3 font-mono text-sm">{codes.map((c) => <span key={c}>{c}</span>)}</div>
      <button type="button" className="mt-2 text-xs font-medium text-brand-600 hover:underline" onClick={() => navigator.clipboard?.writeText(codes.join("\n"))}>Copy all</button>
    </div>
  );
}

export function SecurityPanel({ initial, lowRecovery }: { initial: SecurityState; lowRecovery: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [state, setState] = useState(initial);
  const [modal, setModal] = useState<null | "setup" | "disable" | "recovery">(null);
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    setState(await api<SecurityState>(URL_));
    router.refresh();
  };
  const close = () => {
    setModal(null);
    setSetup(null);
    setCodes(null);
    setError("");
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as ClientApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const fd = (e: React.FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
  const tf = state.twoFactor;
  // This device first, then the most recently active — at most 10 rows.
  const shown = [...state.sessions.filter((s) => s.current), ...state.sessions.filter((s) => !s.current)].slice(0, 10);
  const hidden = state.sessions.length - shown.length;

  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader title="Two-factor authentication" description="Sign-in asks for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) after your password." />
        <div className="space-y-3 p-5 text-sm">
          {tf.enabled ? (
            <>
              <p className="flex items-center gap-2"><ShieldCheck className="size-4 text-emerald-600" /> <Badge tone="green">On</Badge> <span className="text-muted">since {fmtDateTime(tf.enabledAt)}</span></p>
              <p className={tf.recoveryCodesLeft <= 3 ? "text-amber-700" : "text-muted"}>{tf.recoveryCodesLeft} recovery code{tf.recoveryCodesLeft === 1 ? "" : "s"} left{tf.recoveryCodesLeft <= 3 ? " — generate new ones" : ""}.</p>
              {lowRecovery && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">You signed in with a recovery code and only a few are left. Generate new codes now.</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setModal("recovery")}><KeyRound className="size-4" /> New recovery codes</Button>
                <Button variant="secondary" onClick={() => setModal("disable")}><ShieldOff className="size-4" /> Turn off</Button>
              </div>
            </>
          ) : (
            <>
              <p className="flex items-center gap-2"><Badge>Off</Badge> <span className="text-muted">Recommended for everyone, especially managers and admins.</span></p>
              <Button onClick={() => setModal("setup")}><ShieldCheck className="size-4" /> Turn on</Button>
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Where you're signed in" description="Sign out of devices you don't recognise. Changing your password signs out all other devices." action={state.sessions.length > 1 ? <button className="text-xs font-medium text-rose-600 hover:underline" onClick={() => run(async () => { const r = await api<{ revoked: number }>(`${URL_}?action=revoke-others`, { body: {} }); toast("success", `Signed out ${r.revoked} other session(s)`); await refresh(); })}>Sign out all others</button> : undefined} />
        <ul className="divide-y divide-line">
          {shown.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-5 py-3 text-sm">
              <Laptop className="size-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={s.userAgent ?? undefined}>{device(s.userAgent)} {s.current && <Badge tone="green" className="ml-1">This device</Badge>}</p>
                <p className="text-xs text-muted">{s.ip ? `${s.ip} · ` : ""}signed in {fmtDateTime(s.createdAt)} · last active {fmtDateTime(s.lastSeenAt)}</p>
              </div>
              {!s.current && <button className="text-xs font-medium text-rose-600 hover:underline" onClick={() => run(async () => { await api(`${URL_}?action=revoke`, { body: { sessionId: s.id } }); toast("success", "Signed out"); await refresh(); })}>Sign out</button>}
            </li>
          ))}
        </ul>
        {hidden > 0 && <p className="border-t border-line px-5 py-3 text-xs text-muted">+ {hidden} older session{hidden === 1 ? "" : "s"} — use &ldquo;Sign out all others&rdquo; to end them.</p>}
      </Card>

      <Modal open={modal === "setup"} onClose={close} title="Turn on two-factor authentication" size="sm">
        {codes ? (
          <>
            <RecoveryCodes codes={codes} />
            <Button className="mt-4 w-full" onClick={async () => { close(); await refresh(); }}>I&apos;ve saved them</Button>
          </>
        ) : !setup ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const b = fd(e); run(async () => setSetup(await api(`${URL_}?action=2fa-setup`, { body: b }))); }}>
            <p className="text-sm text-slate-600">Confirm your password to continue.</p>
            {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
            <Field label="Password" required><Input name="password" type="password" autoComplete="current-password" required autoFocus /></Field>
            <Button className="w-full" loading={busy}>Continue</Button>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const b = fd(e); run(async () => setCodes((await api<{ recoveryCodes: string[] }>(`${URL_}?action=2fa-enable`, { body: b })).recoveryCodes)); }}>
            <p className="text-sm text-slate-600">1. Scan this QR code with your authenticator app.</p>
            <div className="mx-auto w-48" dangerouslySetInnerHTML={{ __html: setup.qrSvg }} />
            <p className="text-xs text-muted">Can&apos;t scan? Enter this key: <code className="break-all rounded bg-slate-100 px-1 font-mono text-slate-800">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</code></p>
            <p className="text-sm text-slate-600">2. Enter the 6-digit code the app shows.</p>
            {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
            <Field label="Code" required><Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus /></Field>
            <Button className="w-full" loading={busy}>Turn on</Button>
          </form>
        )}
      </Modal>

      <Modal open={modal === "disable" || modal === "recovery"} onClose={close} title={modal === "disable" ? "Turn off two-factor authentication" : "Generate new recovery codes"} size="sm">
        {codes ? (
          <>
            <RecoveryCodes codes={codes} />
            <Button className="mt-4 w-full" onClick={async () => { close(); await refresh(); }}>I&apos;ve saved them</Button>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const b = fd(e);
              run(async () => {
                if (modal === "disable") {
                  await api(`${URL_}?action=2fa-disable`, { body: b });
                  toast("success", "Two-factor authentication is off");
                  close();
                  await refresh();
                } else setCodes((await api<{ recoveryCodes: string[] }>(`${URL_}?action=2fa-recovery`, { body: b })).recoveryCodes);
              });
            }}
          >
            {modal === "recovery" && <p className="text-sm text-slate-600">Your old recovery codes stop working.</p>}
            {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
            <Field label="Password" required><Input name="password" type="password" autoComplete="current-password" required autoFocus /></Field>
            <Field label="Authenticator or recovery code" required><Input name="code" autoComplete="one-time-code" required /></Field>
            <Button className="w-full" variant={modal === "disable" ? "danger" : "primary"} loading={busy}>{modal === "disable" ? "Turn off" : "Generate"}</Button>
          </form>
        )}
      </Modal>
    </div>
  );
}
