"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, ClientApiError } from "@/lib/client-api";

function Verify() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<{ ok?: boolean; msg: string }>({ msg: "Verifying your email…" });
  useEffect(() => {
    if (!token) return setState({ ok: false, msg: "This link is missing its token." });
    api("/api/v1/auth/verify-email", { body: { token } })
      .then(() => setState({ ok: true, msg: "Your email is verified." }))
      .catch((e: ClientApiError) => setState({ ok: false, msg: e.message }));
  }, [token]);
  return (
    <div className={`rounded-lg border p-4 text-sm ${state.ok === undefined ? "border-line" : state.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
      {state.msg}{" "}
      {state.ok !== undefined && (
        <Link href="/login" className="font-medium underline">
          Continue to sign in
        </Link>
      )}
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Email verification</h1>
      <Suspense>
        <Verify />
      </Suspense>
    </>
  );
}
