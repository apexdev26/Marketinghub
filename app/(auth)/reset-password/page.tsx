"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input } from "@/components/ui";

function Heading() {
  const invite = useSearchParams().get("invite") === "1";
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{invite ? "Welcome! Set your password" : "Choose a new password"}</h1>
      <p className="mb-8 mt-1 text-sm text-muted">{invite ? "Choose a password to activate your account." : "You'll be signed out of other devices."}</p>
    </>
  );
}

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string>("");
  if (!token) return <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">This link is missing its token. Request a new email (or ask your administrator to resend the invitation).</p>;
  if (state === "done")
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
        Password saved. <Link className="font-medium underline" href="/login">Sign in</Link>
      </div>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        if (fd.get("password") !== fd.get("confirm")) return setError("Passwords do not match");
        setState("busy");
        setError("");
        try {
          await api("/api/v1/auth/reset-password", { body: { token, password: fd.get("password") } });
          setState("done");
        } catch (err) {
          const e2 = err as ClientApiError;
          setError(e2.fields?.password?.join(". ") ?? e2.message);
          setState("idle");
        }
      }}
    >
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      <Field label="New password" hint="At least 10 characters with upper & lower case letters and a number.">
        <Input name="password" type="password" autoComplete="new-password" required />
      </Field>
      <Field label="Confirm password">
        <Input name="confirm" type="password" autoComplete="new-password" required />
      </Field>
      <Button className="w-full" size="lg" loading={state === "busy"}>
        Set password
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <>
      <Suspense>
        <Heading />
      </Suspense>
      <Suspense>
        <ResetForm />
      </Suspense>
    </>
  );
}
