"use client";

import Link from "next/link";
import { useState } from "react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input } from "@/components/ui";

export function LoginForm({ next }: { next: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ticket, setTicket] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);

  const fail = (err: unknown) => {
    setError((err as ClientApiError).message);
    setBusy(false);
  };

  if (ticket) {
    return (
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const fd = new FormData(e.currentTarget);
          try {
            const r = await api<{ recoveryCodesLeft?: number }>("/api/v1/auth/login/2fa", { body: { ticket, code: fd.get("code") } });
            window.location.href = r.recoveryCodesLeft !== undefined && r.recoveryCodesLeft <= 3 ? "/profile?recovery=low" : next;
          } catch (err) {
            if ((err as ClientApiError).message.includes("expired")) setTicket(null);
            fail(err);
          }
        }}
      >
        {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p>}
        <p className="text-sm text-slate-600">{recovery ? "Enter one of the recovery codes you saved when you turned on two-factor authentication. Each code works once." : "Enter the 6-digit code from your authenticator app."}</p>
        <Field label={recovery ? "Recovery code" : "Authentication code"}>
          <Input key={String(recovery)} name="code" required autoFocus autoComplete="one-time-code" inputMode={recovery ? "text" : "numeric"} pattern={recovery ? undefined : "\\d{6}"} maxLength={recovery ? 20 : 6} placeholder={recovery ? "xxxx-xxxx-xxxx" : "123456"} />
        </Field>
        <div className="flex justify-between text-xs">
          <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => { setRecovery((r) => !r); setError(""); }}>
            {recovery ? "Use the authenticator app" : "Use a recovery code"}
          </button>
          <button type="button" className="text-muted hover:underline" onClick={() => { setTicket(null); setError(""); }}>
            Start over
          </button>
        </div>
        <Button type="submit" className="w-full" size="lg" loading={busy}>
          Verify
        </Button>
      </form>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const fd = new FormData(e.currentTarget);
        try {
          const r = await api<{ twoFactor?: boolean; ticket?: string }>("/api/v1/auth/login", { body: { email: fd.get("email"), password: fd.get("password") } });
          if (r.twoFactor && r.ticket) {
            setTicket(r.ticket);
            setBusy(false);
            return;
          }
          window.location.href = next;
        } catch (err) {
          fail(err);
        }
      }}
    >
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p>}
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required autoFocus placeholder="you@company.com" />
      </Field>
      <Field label="Password">
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <div className="flex justify-end">
        <Link href="/forgot-password" className="text-xs font-medium text-brand-600 hover:underline">
          Forgot password?
        </Link>
      </div>
      <Button type="submit" className="w-full" size="lg" loading={busy}>
        Sign in
      </Button>
    </form>
  );
}
