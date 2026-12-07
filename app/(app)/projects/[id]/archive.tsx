"use client";

import { useRouter } from "next/navigation";
import { Archive } from "lucide-react";
import { api } from "@/lib/client-api";
import { ConfirmButton, useToast } from "@/components/ui/client";

export function ArchiveProjectButton({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <ConfirmButton
      className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-rose-600 hover:bg-rose-50"
      title="Archive project?"
      message="The project will be hidden from lists. Its tasks are kept. An administrator can restore it from the database."
      confirmLabel="Archive"
      onConfirm={async () => {
        await api(`/api/v1/projects/${id}`, { method: "DELETE" });
        toast("success", "Project archived");
        router.push("/projects");
      }}
    >
      <Archive className="size-4" /> Archive
    </ConfirmButton>
  );
}
