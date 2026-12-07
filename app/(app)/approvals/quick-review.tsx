"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Textarea } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";

export function QuickReview({ taskId }: { taskId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [mode, setMode] = useState<"APPROVE" | "REJECT" | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (decision: "APPROVE" | "REJECT", note?: string) => {
    setBusy(true);
    try {
      await api(`/api/v1/tasks/${taskId}/review`, { body: { decision, note } });
      toast("success", decision === "APPROVE" ? "Approved" : "Revision requested");
      setMode(null);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="success" loading={busy && mode === null} onClick={() => submit("APPROVE")}>
        Approve
      </Button>
      <Button size="sm" variant="secondary" onClick={() => setMode("REJECT")}>
        Revise
      </Button>
      <Modal open={mode === "REJECT"} onClose={() => setMode(null)} title="Request revision" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const note = String(new FormData(e.currentTarget).get("note") ?? "").trim();
            if (!note) return toast("error", "Please explain what needs to change");
            submit("REJECT", note);
          }}
        >
          <Field label="What needs to change?" required>
            <Textarea name="note" rows={4} autoFocus />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button loading={busy}>Send back</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
