"use client";

import { useRouter } from "next/navigation";
import { api, ClientApiError } from "@/lib/client-api";
import { ConfirmButton, useToast } from "@/components/ui/client";
import { buttonClass } from "@/components/ui";

/** Super Admin: reset a locked-out user's two-factor authentication / sign them out everywhere. */
export function UserSecurityActions({ userId, name, twoFactor }: { userId: string; name: string; twoFactor: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const call = (action: string, done: string) => async () => {
    try {
      await api(`/api/v1/users/${userId}?action=${action}`, { body: {} });
      toast("success", done);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    }
  };
  return (
    <>
      {twoFactor && (
        <ConfirmButton className={buttonClass("secondary")} title="Reset two-factor authentication?" message={`${name} will sign in with their password only and can turn two-factor on again. Use this when they've lost their phone and recovery codes. They are signed out everywhere.`} confirmLabel="Reset 2FA" onConfirm={call("reset-2fa", "Two-factor authentication reset")}>
          Reset 2FA
        </ConfirmButton>
      )}
      <ConfirmButton className={buttonClass("secondary")} title="Sign out everywhere?" message={`${name} will be signed out of every device.`} confirmLabel="Sign out" onConfirm={call("sign-out", "Signed out of all devices")}>
        Sign out everywhere
      </ConfirmButton>
    </>
  );
}

/** Re-send the invitation (a new 72-hour set-password link) to someone who hasn't signed in yet. */
export function ResendInvite({ userId, email }: { userId: string; email: string }) {
  const toast = useToast();
  return (
    <ConfirmButton className={buttonClass("secondary")} title="Resend the invitation?" message={`A new invitation email with a set-password link (valid 72 hours) goes to ${email}. Earlier links stop working.`} confirmLabel="Send" danger={false} onConfirm={async () => {
      try {
        await api(`/api/v1/users/${userId}?action=resend-invite`, { body: {} });
        toast("success", `Invitation sent to ${email}`);
      } catch (e) {
        toast("error", (e as ClientApiError).message);
      }
    }}>
      Resend invitation
    </ConfirmButton>
  );
}
