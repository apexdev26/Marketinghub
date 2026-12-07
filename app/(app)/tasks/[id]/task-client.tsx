"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { CheckCircle2, FileText, Image as ImageIcon, Pencil, Play, RotateCcw, Send, Trash2, Upload, XCircle } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Avatar, Button, Field, Textarea } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";
import { TaskFormModal, type TaskFormValues } from "@/components/forms/task-form";
import { bytes, cn, timeAgo } from "@/lib/utils";

type Perms = { isManager: boolean; isOwner: boolean; canDelete: boolean; userId: string };

export function TaskActions({ task, perms }: { task: TaskFormValues & { id: string; status: string; progress: number; actualHours: number | null }; perms: Perms }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [review, setReview] = useState<"APPROVE" | "REJECT" | null>(null);
  const [progress, setProgress] = useState(task.progress);
  const canWork = perms.isManager || perms.isOwner;

  const patch = async (body: Record<string, unknown>, msg: string) => {
    setBusy(msg);
    try {
      await api(`/api/v1/tasks/${task.id}`, { method: "PATCH", body });
      toast("success", msg);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const s = task.status;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {canWork && (s === "NOT_STARTED" || s === "REVISION_REQUIRED") && (
          <Button size="sm" onClick={() => patch({ status: "IN_PROGRESS" }, "Task started")} loading={busy === "Task started"}>
            <Play className="size-3.5" /> Start work
          </Button>
        )}
        {canWork && (s === "IN_PROGRESS" || s === "REVISION_REQUIRED") && (
          <Button size="sm" variant="primary" onClick={() => patch({ status: "UNDER_REVIEW", progress: Math.max(progress, 90) }, "Submitted for approval")} loading={busy === "Submitted for approval"}>
            <Send className="size-3.5" /> Submit for approval
          </Button>
        )}
        {perms.isManager && s === "UNDER_REVIEW" && (
          <>
            <Button size="sm" variant="success" onClick={() => setReview("APPROVE")}>
              <CheckCircle2 className="size-3.5" /> Approve
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setReview("REJECT")}>
              <XCircle className="size-3.5 text-amber-600" /> Request revision
            </Button>
          </>
        )}
        {perms.isManager && s === "COMPLETED" && (
          <Button size="sm" variant="secondary" onClick={() => patch({ status: "IN_PROGRESS" }, "Task reopened")}>
            <RotateCcw className="size-3.5" /> Reopen
          </Button>
        )}
        {perms.isManager && s !== "COMPLETED" && s !== "UNDER_REVIEW" && (
          <Button size="sm" variant="secondary" onClick={() => patch({ status: "COMPLETED" }, "Marked completed")}>
            <CheckCircle2 className="size-3.5 text-emerald-600" /> Mark complete
          </Button>
        )}
        {perms.isManager && (
          <Button size="sm" variant="secondary" onClick={() => setEdit(true)}>
            <Pencil className="size-3.5" /> Edit
          </Button>
        )}
        {perms.canDelete && (
          <ConfirmButton
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
            title="Delete task?"
            message="This permanently deletes the task with its comments, files and history. This cannot be undone."
            confirmLabel="Delete task"
            onConfirm={async () => {
              await api(`/api/v1/tasks/${task.id}`, { method: "DELETE" });
              toast("success", "Task deleted");
              router.push("/tasks");
            }}
          >
            <Trash2 className="size-3.5" /> Delete
          </ConfirmButton>
        )}
      </div>

      {canWork && s !== "COMPLETED" && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-slate-50/60 p-3">
          <label className="text-xs font-medium text-slate-600" htmlFor="progress">
            Progress
          </label>
          <input id="progress" type="range" min={0} max={100} step={5} value={progress} onChange={(e) => setProgress(Number(e.target.value))} className="flex-1 accent-brand-600" />
          <span className="w-10 text-right text-sm font-medium">{progress}%</span>
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const h = new FormData(e.currentTarget).get("actualHours");
              patch({ progress, actualHours: h === "" ? null : Number(h) }, "Progress updated");
            }}
          >
            <input name="actualHours" type="number" min={0} step={0.25} defaultValue={task.actualHours ?? ""} placeholder="Hours spent" className="h-8 w-28 rounded-md border border-line bg-white px-2 text-sm" />
            <Button size="sm" variant="secondary" loading={busy === "Progress updated"}>
              Update
            </Button>
          </form>
        </div>
      )}

      <TaskFormModal open={edit} onClose={() => setEdit(false)} initial={task} canAssign currentUserId={perms.userId} />

      <Modal
        open={!!review}
        onClose={() => setReview(null)}
        title={review === "APPROVE" ? "Approve task" : "Request revision"}
        size="sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const note = new FormData(e.currentTarget).get("note");
            if (review === "REJECT" && !note) return toast("error", "Please explain what needs to change");
            setBusy("review");
            try {
              await api(`/api/v1/tasks/${task.id}/review`, { body: { decision: review, note } });
              toast("success", review === "APPROVE" ? "Task approved" : "Revision requested");
              setReview(null);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            } finally {
              setBusy(null);
            }
          }}
        >
          <Field label={review === "APPROVE" ? "Note (optional)" : "What needs to change?"} required={review === "REJECT"}>
            <Textarea name="note" rows={4} autoFocus />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setReview(null)}>
              Cancel
            </Button>
            <Button variant={review === "APPROVE" ? "success" : "primary"} loading={busy === "review"}>
              {review === "APPROVE" ? "Approve" : "Send back"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CommentBox({ taskId }: { taskId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        const body = String(fd.get("body") ?? "").trim();
        if (!body) return;
        setBusy(true);
        try {
          await api(`/api/v1/tasks/${taskId}/comments`, { body: { body, isWorkNote: fd.get("isWorkNote") === "on" } });
          form.reset();
          router.refresh();
        } catch (err) {
          toast("error", (err as ClientApiError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Textarea name="body" rows={3} placeholder="Add a comment or work note…" maxLength={5000} />
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" name="isWorkNote" className="accent-brand-600" /> Mark as work note
        </label>
        <Button size="sm" loading={busy}>
          Comment
        </Button>
      </div>
    </form>
  );
}

export function Attachments({ taskId, items, canUpload, userId, isManager }: { taskId: string; items: { id: string; fileName: string; mimeType: string; size: number; createdAt: Date; uploadedBy: { id: string; fullName: string } }[]; canUpload: boolean; userId: string; isManager: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    setBusy(true);
    try {
      await api(`/api/v1/tasks/${taskId}/attachments`, { form: fd });
      toast("success", `${files.length} file(s) uploaded`);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-3">
      {canUpload && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            upload(e.dataTransfer.files);
          }}
          onClick={() => input.current?.click()}
          className={cn("flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed px-4 py-5 text-center text-xs text-muted transition-colors", drag ? "border-brand-500 bg-brand-50" : "border-line hover:border-brand-300")}
        >
          <Upload className="size-4 text-slate-400" />
          {busy ? "Uploading…" : "Drop files or click to upload (images, PDF, Office, CSV, video · max 20 MB)"}
          <input ref={input} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
        </div>
      )}
      {items.length === 0 && <p className="text-xs text-muted">No files yet.</p>}
      <ul className="space-y-1.5">
        {items.map((a) => (
          <li key={a.id} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2">
            {a.mimeType.startsWith("image/") ? <ImageIcon className="size-4 text-sky-500" /> : <FileText className="size-4 text-slate-400" />}
            <a href={`/api/v1/attachments/${a.id}${a.mimeType.startsWith("image/") ? "?inline=1" : ""}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm font-medium hover:text-brand-600">
              {a.fileName}
            </a>
            <span className="shrink-0 text-[11px] text-muted">
              {bytes(a.size)} · {a.uploadedBy.fullName} · {timeAgo(a.createdAt)}
            </span>
            {(isManager || a.uploadedBy.id === userId) && (
              <ConfirmButton
                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                title="Delete file?"
                message={`"${a.fileName}" will be permanently deleted.`}
                confirmLabel="Delete"
                onConfirm={async () => {
                  await api(`/api/v1/attachments/${a.id}`, { method: "DELETE" });
                  router.refresh();
                }}
              >
                <Trash2 className="size-3.5" />
              </ConfirmButton>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CommentItem({ c }: { c: { id: string; body: string; isWorkNote: boolean; createdAt: Date; author: { fullName: string; avatarUrl: string | null } } }) {
  return (
    <li className="flex gap-3">
      <Avatar name={c.author.fullName} src={c.author.avatarUrl} size={28} />
      <div className={cn("min-w-0 flex-1 rounded-lg px-3 py-2", c.isWorkNote ? "border border-amber-200 bg-amber-50/60" : "bg-slate-50")}>
        <p className="text-xs">
          <span className="font-semibold text-ink">{c.author.fullName}</span>
          <span className="text-muted"> · {timeAgo(c.createdAt)}</span>
          {c.isWorkNote && <span className="ml-1 font-medium text-amber-700">· Work note</span>}
        </p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">{c.body}</p>
      </div>
    </li>
  );
}
