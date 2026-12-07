"use client";

import { useRouter } from "next/navigation";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui";

export function MarkAllRead() {
  const router = useRouter();
  return (
    <Button variant="secondary" onClick={() => api("/api/v1/notifications", { method: "PATCH", body: { all: true } }).then(() => router.refresh())}>
      Mark all as read
    </Button>
  );
}
