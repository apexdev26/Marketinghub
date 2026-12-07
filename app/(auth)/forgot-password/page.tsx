"use client";

import Link from "next/link";
import { useState } from "react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input } from "@/components/ui";

export default function ForgotPasswordPage() {
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState("");
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mb-8 mt-1 text-sm text-muted">We&apos;ll email you a link to choose a new password.</p>
      {state === "sent" ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">If an account exists for that email, a reset link has been sent. It expires in 1 hour.</div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setState("busy");
            setError("");
            try {
              await api("/api/v1/auth/forgot-password", { body: { email: new FormData(e.currentTarget).get("email") } });
              setState("sent");
            } catch (err) {
              setError((err as ClientApiError).message);
              setState("idle");
            }
          }}
        >
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          <Field label="Email">
            <Input name="email" type="email" required autoFocus />
          </Field>
          <Button className="w-full" size="lg" loading={state === "busy"}>
            Send reset link
          </Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
