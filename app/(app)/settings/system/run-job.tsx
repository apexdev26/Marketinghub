"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, ClientApiError } from "@/lib/client-api";
import { useToast } from "@/components/ui/client";

export function RunJobButton({ job }: { job: string }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();
  return (
    <button
      disabled={busy}
      className="text-xs font-medium text-brand-600 hover:underline disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api<{ result: { error?: string; skipped?: string } | null }>(`/api/v1/system?job=${job}`, { body: {} });
          if (r.result?.error) toast("error", `${job} failed: ${r.result.error}`);
          else toast("success", r.result?.skipped ? `${job}: ${r.result.skipped}` : `${job} finished`);
          router.refresh();
        } catch (e) {
          toast("error", (e as ClientApiError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Running…" : "Run now"}
    </button>
  );
}
