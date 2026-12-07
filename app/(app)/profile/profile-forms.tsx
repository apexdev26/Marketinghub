"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { useToast } from "@/components/ui/client";
import { ApiForm } from "@/components/forms/api-form";

export function ProfileForms({ initial, verified }: { initial: { fullName: string; phone: string | null; avatarUrl: string | null }; verified: boolean }) {
  const toast = useToast();
  const [pwKey, setPwKey] = useState(0);
  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader title="Edit profile" />
        <ApiForm url="/api/v1/me" method="PATCH" successMessage="Profile saved" className="space-y-4 p-5" footer={(busy) => <Button loading={busy}>Save profile</Button>}>
          <Field label="Full name" required>
            <Input name="fullName" defaultValue={initial.fullName} required />
          </Field>
          <Field label="Phone">
            <Input name="phone" defaultValue={initial.phone ?? ""} />
          </Field>
          <Field label="Profile photo URL">
            <Input name="avatarUrl" type="url" defaultValue={initial.avatarUrl ?? ""} />
          </Field>
        </ApiForm>
      </Card>
      <Card>
        <CardHeader title="Change password" description="Other devices will be signed out." />
        <ApiForm
          key={pwKey}
          url="/api/v1/me"
          method="PUT"
          successMessage="Password changed"
          onSuccess={() => setPwKey((k) => k + 1)}
          className="space-y-4 p-5"
          footer={(busy) => <Button loading={busy}>Change password</Button>}
        >
          <Field label="Current password" required>
            <Input name="currentPassword" type="password" autoComplete="current-password" required />
          </Field>
          <Field label="New password" hint="10+ characters with upper & lower case letters and a number" required>
            <Input name="newPassword" type="password" autoComplete="new-password" required />
          </Field>
        </ApiForm>
        {!verified && (
          <div className="border-t border-line px-5 py-4 text-sm">
            Your email isn&apos;t verified.{" "}
            <button
              className="font-medium text-brand-600 hover:underline"
              onClick={() => api("/api/v1/auth/verify-email", { method: "PUT" }).then(() => toast("success", "Verification email sent"))}
            >
              Resend verification email
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
