"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui";
import { RecordFormModal, type RecordValues } from "@/components/seo/record-form";

export function EditPageButton({ page, currentUserId, isMember }: { page: RecordValues; currentUserId: string; isMember: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Pencil className="size-4" /> Edit
      </Button>
      <RecordFormModal resource="pages" open={open} onClose={() => setOpen(false)} initial={page} currentUserId={currentUserId} isMember={isMember} />
    </>
  );
}
