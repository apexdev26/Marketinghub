"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui";
import { RESOURCES, type ResourceKey } from "@/lib/seo/defs";
import { RecordFormModal } from "./record-form";

export function AddRecordButton({ resource, defaultCompanyId, currentUserId, isMember }: { resource: ResourceKey; defaultCompanyId?: string; currentUserId: string; isMember: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" /> Add {RESOURCES[resource].singular}
      </Button>
      <RecordFormModal resource={resource} open={open} onClose={() => setOpen(false)} defaultCompanyId={defaultCompanyId} currentUserId={currentUserId} isMember={isMember} initial={isMember ? { assigneeId: currentUserId } : undefined} />
    </>
  );
}
