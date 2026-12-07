"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { CheckCircle2, ExternalLink, ImagePlus, Send, Trash2, Undo2, X } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { ConfirmButton, Modal, useToast } from "@/components/ui/client";
import { PostFields, readPostForm, toLocalInput, fromLocalInput, type AccountOpt, type UserOpt } from "@/components/social/post-form";
import { bytes } from "@/lib/utils";

type Media = { id: string; fileName: string; mimeType: string; size: number };
export type PostView = {
  id: string;
  status: string;
  accountId: string;
  title: string | null;
  caption: string | null;
  hashtags: string[];
  link: string | null;
  scheduledAt: string | null;
  assigneeId: string | null;
  media: Media[];
  permalink: string | null;
  connected: boolean;
  manualAccount: boolean;
  externalId: string | null;
  /** The submission the reviewer is looking at — approving a newer resubmission from a stale page is refused. */
  submittedAt: string | null;
};
export type Perms = { canEdit: boolean; canSubmit: boolean; canWithdraw: boolean; canReview: boolean; selfApprovalBlocked: boolean; canPublish: boolean; canMarkPublished: boolean; canMetrics: boolean; canDelete: boolean; canAssign: boolean };

function useAction() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast("success", ok);
      router.refresh();
      return true;
    } catch (e) {
      toast("error", (e as ClientApiError).message);
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export function PostEditor({ post, accounts, users, perms, meId }: { post: PostView; accounts: AccountOpt[]; users: UserOpt[]; perms: Perms; meId: string }) {
  const { busy, run } = useAction();
  if (!perms.canEdit) return null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const body = readPostForm(e.currentTarget);
        // Only send the time when it changed (an unchanged time that has already passed must not fail validation).
        const unchanged = body.scheduledAt === fromLocalInput(toLocalInput(post.scheduledAt));
        run("save", () => api(`/api/v1/social/posts/${post.id}`, { method: "PATCH", body: { ...body, scheduledAt: unchanged ? undefined : body.scheduledAt } }), ["APPROVED", "SCHEDULED", "FAILED"].includes(post.status) ? "Saved — content changes send the post back for approval" : "Saved");
      }}
    >
      <PostFields accounts={accounts} users={users} canAssign={perms.canAssign} meId={meId} value={post} />
      <div className="mt-4 flex justify-end">
        <Button loading={busy === "save"}>Save changes</Button>
      </div>
    </form>
  );
}

export function MediaManager({ post, editable }: { post: PostView; editable: boolean }) {
  const { busy, run } = useAction();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      {post.media.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {post.media.map((m) => (
            <li key={m.id} className="group relative overflow-hidden rounded-lg border border-line bg-slate-50">
              {m.mimeType.startsWith("video/") ? (
                <video src={`/api/v1/social/media/${m.id}`} controls preload="metadata" className="aspect-square w-full object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/v1/social/media/${m.id}`} alt={m.fileName} className="aspect-square w-full object-cover" />
              )}
              <p className="truncate px-2 py-1 text-[11px] text-muted">{m.fileName} · {bytes(m.size)}</p>
              {editable && (
                <button type="button" aria-label={`Remove ${m.fileName}`} disabled={busy === m.id} onClick={() => run(m.id, () => api(`/api/v1/social/media/${m.id}`, { method: "DELETE" }), "Removed")} className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1 text-slate-600 shadow hover:text-rose-600">
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No media — text/link post.</p>
      )}
      {editable && (
        <>
          <input
            ref={input}
            type="file"
            hidden
            accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm"
            multiple
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              for (const f of files) {
                const fd = new FormData();
                fd.append("file", f);
                const ok = await run("upload", () => api(`/api/v1/social/posts/${post.id}/media`, { form: fd }), `Uploaded ${f.name}`);
                if (!ok) break;
              }
            }}
          />
          <Button type="button" variant="secondary" size="sm" className="mt-3" loading={busy === "upload"} onClick={() => input.current?.click()}>
            <ImagePlus className="size-3.5" /> Add images or a video
          </Button>
          <p className="mt-1 text-[11px] text-muted">Up to 10 images (JPG/PNG/GIF/WebP, 10 MB each) or one video (MP4/MOV/WebM, 100 MB).</p>
        </>
      )}
    </div>
  );
}

export function WorkflowActions({ post, perms }: { post: PostView; perms: Perms }) {
  const router = useRouter();
  const { busy, run } = useAction();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [markOpen, setMarkOpen] = useState(false);
  const act = (a: string, ok: string, body?: unknown) => run(a, () => api(`/api/v1/social/posts/${post.id}/${a}`, { method: "POST", body }), ok);
  return (
    <div className="flex flex-wrap gap-2">
      {perms.canSubmit && (
        <Button size="sm" loading={busy === "submit"} onClick={() => act("submit", "Sent for approval")}>
          <Send className="size-3.5" /> Submit for approval
        </Button>
      )}
      {perms.canWithdraw && (
        <Button size="sm" variant="secondary" loading={busy === "withdraw"} onClick={() => act("withdraw", "Withdrawn — back to draft")}>
          <Undo2 className="size-3.5" /> Withdraw
        </Button>
      )}
      {perms.canReview && (
        <>
          <Button size="sm" loading={busy === "approve"} disabled={perms.selfApprovalBlocked} title={perms.selfApprovalBlocked ? "You wrote or are assigned to this post — another manager needs to approve it" : undefined} onClick={() => act("approve", post.connected && post.scheduledAt && new Date(post.scheduledAt) > new Date() ? "Approved — it will publish at the scheduled time" : "Approved", { submittedAt: post.submittedAt })}>
            <CheckCircle2 className="size-3.5" /> Approve
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setRejectOpen(true)}>
            Request changes
          </Button>
        </>
      )}
      {perms.canPublish && (
        <ConfirmButton
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
          danger={false}
          title={post.status === "FAILED" ? "Retry publishing?" : "Publish now?"}
          message={post.status === "FAILED" ? "Check the page first: if the earlier attempt actually went through, retrying will post it twice." : "The post goes live on the page immediately."}
          confirmLabel={post.status === "FAILED" ? "Retry" : "Publish"}
          onConfirm={async () => {
            await act("publish", "Published");
          }}
        >
          <Send className="size-3.5" /> {post.status === "FAILED" ? "Retry publishing" : "Publish now"}
        </ConfirmButton>
      )}
      {post.status === "SCHEDULED" && perms.canPublish && (
        <Button size="sm" variant="secondary" loading={busy === "unschedule"} onClick={() => act("unschedule", "Removed from the schedule (still approved)")}>
          Unschedule
        </Button>
      )}
      {perms.canMarkPublished && (
        <Button size="sm" variant="secondary" onClick={() => setMarkOpen(true)}>
          <CheckCircle2 className="size-3.5" /> Record as published
        </Button>
      )}
      {perms.canDelete && (
        <ConfirmButton
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
          title={post.status === "PUBLISHED" ? "Remove this post from MarketingHub?" : "Delete this post?"}
          message={post.status === "PUBLISHED" ? "It stays live on the platform; only MarketingHub's copy and its numbers are removed." : "The draft and its media are deleted."}
          confirmLabel="Delete"
          onConfirm={async () => {
            await api(`/api/v1/social/posts/${post.id}`, { method: "DELETE" });
            router.push("/social/calendar");
            router.refresh();
          }}
        >
          <Trash2 className="size-3.5" /> Delete
        </ConfirmButton>
      )}
      {perms.canDelete && post.status === "PUBLISHED" && post.connected && post.externalId && (
        <ConfirmButton
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
          title="Delete on Facebook too?"
          message="The post is permanently deleted from the Facebook Page (with its comments and reactions) and removed here. This can't be undone."
          confirmLabel="Delete on Facebook"
          onConfirm={async () => {
            await api(`/api/v1/social/posts/${post.id}?remote=1`, { method: "DELETE" });
            router.push("/social/calendar");
            router.refresh();
          }}
        >
          <Trash2 className="size-3.5" /> Delete on Facebook
        </ConfirmButton>
      )}

      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title="Request changes" description="The author sees your note and can edit and resubmit." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const note = String(new FormData(e.currentTarget).get("note") ?? "");
            if (await act("reject", "Changes requested", { note, submittedAt: post.submittedAt })) setRejectOpen(false);
          }}
        >
          <Field label="What needs to change?" required>
            <Textarea name="note" required minLength={3} rows={4} />
          </Field>
          <div className="flex justify-end">
            <Button loading={busy === "reject"}>Send back</Button>
          </div>
        </form>
      </Modal>
      <Modal open={markOpen} onClose={() => setMarkOpen(false)} title="Record as published" description="For accounts without API publishing: after posting it on the platform, record when and where." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const at = String(fd.get("publishedAt") ?? "");
            if (await act("mark-published", "Recorded as published", { permalink: fd.get("permalink") || null, publishedAt: at ? fromLocalInput(at) : null })) setMarkOpen(false);
          }}
        >
          <Field label="Link to the live post">
            <Input name="permalink" type="url" placeholder="https://" defaultValue={post.permalink ?? ""} />
          </Field>
          <Field label="Published at" hint="Leave empty for now">
            <Input name="publishedAt" type="datetime-local" defaultValue={toLocalInput(new Date().toISOString())} />
          </Field>
          <div className="flex justify-end">
            <Button loading={busy === "mark-published"}>Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ManualMetrics({ postId, value }: { postId: string; value: Record<string, number | null> }) {
  const { busy, run } = useAction();
  const fields: [string, string][] = [["reach", "Reach"], ["impressions", "Impressions"], ["reactions", "Reactions / likes"], ["comments", "Comments"], ["shares", "Shares"], ["clicks", "Link clicks"], ["videoViews", "Video views"]];
  return (
    <form
      className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const body = Object.fromEntries(fields.map(([k]) => [k, fd.get(k) === "" ? null : Number(fd.get(k))]));
        run("metrics", () => api(`/api/v1/social/posts/${postId}/metrics`, { method: "POST", body }), "Performance saved (manual entry)");
      }}
    >
      {fields.map(([k, l]) => (
        <Field key={k} label={l}>
          <Input name={k} type="number" min={0} step={1} defaultValue={value[k] ?? ""} />
        </Field>
      ))}
      <div className="col-span-2 flex items-end justify-end sm:col-span-4">
        <Button size="sm" loading={busy === "metrics"}>Save numbers</Button>
      </div>
    </form>
  );
}

export function PermalinkButton({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-medium hover:bg-slate-50">
      <ExternalLink className="size-3.5" /> View live post
    </a>
  );
}
