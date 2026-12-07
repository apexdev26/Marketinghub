"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, Pencil, RefreshCw, Send, Star, XCircle } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Avatar, Badge, Button, Field, Input, Select, SourceBadge, Textarea } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";
import { fmtDate, timeAgo } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const Stars = ({ n, size = 14 }: { n: number; size?: number }) => (
  <span className="inline-flex" aria-label={`${n} stars`}>
    {[1, 2, 3, 4, 5].map((i) => (
      <Star key={i} style={{ width: size, height: size }} className={i <= n ? "fill-amber-400 text-amber-400" : "text-slate-300"} />
    ))}
  </span>
);

const TEMPLATES = {
  positive: (name: string) => `Hi ${name}, thank you so much for your kind review! We're delighted you had a great experience and look forward to seeing you again.`,
  neutral: (name: string) => `Hi ${name}, thank you for your feedback. We're always looking to improve — if you have a moment, we'd love to hear more about how we could make your next visit even better.`,
  negative: (name: string) => `Hi ${name}, we're sorry to hear about your experience. This isn't the standard we aim for. Please contact us directly so we can understand what happened and make it right.`,
};

export function ReviewCard({ r, members, userId, isManager }: { r: any; members: { id: string; fullName: string }[]; userId: string; isManager: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const open = r.responses.find((x: any) => ["DRAFT", "PENDING_APPROVAL", "REJECTED", "APPROVED"].includes(x.status));
  const [text, setText] = useState<string>(open?.body ?? "");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [reject, setReject] = useState(false);
  const answered = !!r.replyText;
  // Publishing through the API needs a live connection; otherwise the reply is posted by hand and recorded.
  const apiPublish = !!(r.profile.integrationId && r.externalId && r.source === "API");
  const first = (r.reviewerName ?? "there").split(" ")[0];
  const canWrite = !isManager ? !r.assigneeId || r.assigneeId === userId : true;

  const call = async (key: string, url: string, body?: unknown, msg?: string) => {
    setBusy(key);
    try {
      await api(url, { method: "POST", body: body ?? {} });
      if (msg) toast("success", msg);
      setEditing(false);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar name={r.reviewerName ?? "?"} size={34} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{r.reviewerName ?? "Anonymous"}</span>
            <Stars n={r.rating} />
            <span className="text-xs text-muted">{fmtDate(r.reviewedAt)} · {r.profile.name}{r.profile.company && ` · ${r.profile.company.name}`}</span>
            <SourceBadge source={r.source} />
            {answered ? <Badge tone="green">Answered</Badge> : <Badge tone={r.rating <= 2 ? "red" : "amber"}>Unanswered</Badge>}
          </p>
          {r.content ? <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-700">{r.content}</p> : <p className="mt-1.5 text-sm italic text-muted">Rating only, no text.</p>}
          {answered && (
            <div className="mt-2 rounded-lg border-l-4 border-emerald-300 bg-emerald-50/60 px-3 py-2 text-sm">
              <p className="text-xs font-medium text-emerald-800">Reply on Google {r.repliedAt && `· ${timeAgo(r.repliedAt)}`}</p>
              <p className="mt-0.5 whitespace-pre-wrap text-slate-700">{r.replyText}</p>
            </div>
          )}
          {open && !editing && (
            <div className="mt-2 rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm">
              <p className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={open.status === "PENDING_APPROVAL" ? "violet" : open.status === "APPROVED" ? "green" : open.status === "REJECTED" ? "amber" : "slate"}>{open.status.replace("_", " ").toLowerCase()}</Badge>
                <span className="text-muted">by {open.author?.fullName}{open.approver && ` · reviewed by ${open.approver.fullName}`}</span>
              </p>
              <p className="mt-1 whitespace-pre-wrap">{open.body}</p>
              {open.reviewNote && <p className="mt-1 text-xs text-amber-800">Note: {open.reviewNote}</p>}
              {open.publishError && <p className="mt-1 text-xs text-rose-700">Publishing failed: {open.publishError}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                {canWrite && ["DRAFT", "REJECTED"].includes(open.status) && (
                  <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                    <Pencil className="size-3.5" /> Edit
                  </Button>
                )}
                {canWrite && open.status === "DRAFT" && (
                  <Button size="sm" loading={busy === "submit"} onClick={() => call("submit", `/api/v1/google/reviews/${r.id}/submit`, { body: open.body }, "Sent for approval")}>
                    <Send className="size-3.5" /> Submit for approval
                  </Button>
                )}
                {isManager && open.status === "PENDING_APPROVAL" && (
                  <>
                    <Button size="sm" variant="success" loading={busy === "approve"} onClick={() => call("approve", `/api/v1/google/reviews/${open.id}/approve`, {}, apiPublish ? "Approved and published to Google" : "Approved")}>
                      <CheckCircle2 className="size-3.5" /> Approve{apiPublish ? " & publish" : ""}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setReject(true)}>
                      <XCircle className="size-3.5 text-amber-600" /> Request changes
                    </Button>
                  </>
                )}
                {isManager && open.status === "APPROVED" && apiPublish && (
                  <Button size="sm" loading={busy === "publish"} onClick={() => call("publish", `/api/v1/google/reviews/${open.id}/publish`, {}, "Published to Google")}>
                    <RefreshCw className="size-3.5" /> Retry publish
                  </Button>
                )}
                {open.status === "APPROVED" && !(apiPublish) && (
                  <Button size="sm" variant="secondary" loading={busy === "posted"} onClick={() => call("posted", `/api/v1/google/reviews/${open.id}/posted`, {}, "Recorded as posted")}>
                    I posted it on Google
                  </Button>
                )}
              </div>
            </div>
          )}
          {(editing || (!open && !answered)) && canWrite && (
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap gap-1.5 text-xs">
                <span className="text-muted">Templates:</span>
                {(Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]).map((k) => (
                  <button key={k} type="button" className="rounded border border-line px-2 py-0.5 capitalize hover:bg-slate-50" onClick={() => setText(TEMPLATES[k](first))}>
                    {k}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={busy === "ai"}
                  className="inline-flex items-center gap-1 rounded border border-brand-200 bg-brand-50 px-2 py-0.5 font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-50"
                  onClick={async () => {
                    setBusy("ai");
                    try {
                      // The AI draft is saved as this review's reply draft — it still needs a manager's approval before Google.
                      const g = await api<{ id: string }>("/api/v1/ai/generations", { body: { companyId: r.profile.companyId ?? r.profile.company?.id, task: "review_reply", inputs: { reviewId: r.id } } });
                      await api(`/api/v1/ai/generations/${g.id}/apply`, { body: { kind: "review_reply" } });
                      toast("success", "AI draft saved — edit it if needed, then submit for approval");
                      setEditing(false);
                      router.refresh();
                    } catch (e) {
                      toast("error", (e as ClientApiError).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === "ai" ? "Drafting…" : "✨ Draft with AI"}
                </button>
              </div>
              <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} placeholder="Write a reply…" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={busy === "draft"} disabled={text.trim().length < 2} onClick={() => call("draft", `/api/v1/google/reviews/${r.id}/draft`, { body: text }, "Draft saved")}>
                  Save draft
                </Button>
                <Button size="sm" loading={busy === "submit2"} disabled={text.trim().length < 2} onClick={() => call("submit2", `/api/v1/google/reviews/${r.id}/submit`, { body: text }, "Sent for manager approval")}>
                  <Send className="size-3.5" /> Submit for approval
                </Button>
                {editing && (
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                    Cancel
                  </Button>
                )}
              </div>
              <p className="text-[11px] text-muted">Every reply is approved by a manager before it is published.</p>
            </div>
          )}
        </div>
        <select
          aria-label="Assign review"
          className="h-8 max-w-[160px] rounded-md border border-line bg-white px-2 text-xs"
          value={r.assigneeId ?? ""}
          disabled={!isManager && r.assigneeId && r.assigneeId !== userId}
          onChange={(e) => call("assign", `/api/v1/google/reviews/${r.id}/assign`, { assigneeId: e.target.value || null }, "Assignment updated")}
        >
          <option value="">Unassigned</option>
          {(isManager ? members : members.filter((m) => m.id === userId)).map((m) => (
            <option key={m.id} value={m.id}>
              {m.fullName}
            </option>
          ))}
        </select>
      </div>
      <Modal open={reject} onClose={() => setReject(false)} title="Request changes" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const note = String(new FormData(e.currentTarget).get("note") ?? "").trim();
            if (!note) return toast("error", "Explain what should change");
            setReject(false);
            call("reject", `/api/v1/google/reviews/${open.id}/reject`, { note }, "Sent back to the author");
          }}
        >
          <Field label="What should change?" required>
            <Textarea name="note" rows={3} autoFocus />
          </Field>
          <div className="mt-3 flex justify-end">
            <Button>Send back</Button>
          </div>
        </form>
      </Modal>
    </li>
  );
}

export function ProfileActions({ profile, canManage }: { profile: any; canManage: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [add, setAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const connected = !!profile.integrationId;
  return (
    <span className="flex flex-wrap gap-1">
      {canManage && connected && (
        <Button size="sm" variant="ghost" loading={busy} onClick={async () => {
          setBusy(true);
          try {
            const r = await api<{ reviews?: number; new?: number }>(`/api/v1/google/sources/gbp/${profile.id}/sync`, { method: "POST" });
            toast("success", `Synced ${r.reviews ?? 0} reviews${r.new ? ` (${r.new} new)` : ""}`);
            router.refresh();
          } catch (e) {
            toast("error", (e as ClientApiError).message);
          } finally {
            setBusy(false);
          }
        }}>
          <RefreshCw className="size-3.5" /> Sync
        </Button>
      )}
      {canManage && (
        <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>
          <Pencil className="size-3.5" /> {connected ? "Edit description" : "Edit"}
        </Button>
      )}
      {!connected && (
        <Button size="sm" variant="ghost" onClick={() => setAdd(true)}>
          <Star className="size-3.5" /> Add review
        </Button>
      )}
      <Modal open={edit} onClose={() => setEdit(false)} title={connected ? "Update business description on Google" : "Edit profile"} description={connected ? "Pushed to Google through the Business Profile API (max 750 characters)." : undefined}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const body: Record<string, unknown> = connected ? { description: fd.get("description") } : Object.fromEntries(["name", "address", "phone", "website", "category", "description"].map((k) => [k, fd.get(k)]));
            try {
              await api(`/api/v1/google/sources/gbp/${profile.id}`, { method: "PATCH", body });
              toast("success", connected ? "Description updated on Google" : "Profile saved");
              setEdit(false);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            }
          }}
        >
          {!connected && (
            <>
              <Field label="Name" required><Input name="name" defaultValue={profile.name} required /></Field>
              <Field label="Address"><Input name="address" defaultValue={profile.address ?? ""} /></Field>
              <Field label="Phone"><Input name="phone" defaultValue={profile.phone ?? ""} /></Field>
              <Field label="Website"><Input name="website" type="url" defaultValue={profile.website ?? ""} /></Field>
              <Field label="Primary category"><Input name="category" defaultValue={profile.category ?? ""} /></Field>
            </>
          )}
          <Field label="Business description" hint="Max 750 characters">
            <Textarea name="description" rows={5} maxLength={750} defaultValue={profile.description ?? ""} />
          </Field>
          <div className="flex justify-end"><Button>Save</Button></div>
        </form>
      </Modal>
      <Modal open={add} onClose={() => setAdd(false)} title="Record a review manually" description="For profiles without API access. Labelled “Manual entry”." size="sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            try {
              await api(`/api/v1/google/sources/gbp/${profile.id}/reviews`, { body: { reviewerName: fd.get("reviewerName"), rating: Number(fd.get("rating")), content: fd.get("content"), reviewedAt: fd.get("reviewedAt"), replyText: fd.get("replyText") } });
              toast("success", "Review recorded");
              setAdd(false);
              router.refresh();
            } catch (err) {
              toast("error", (err as ClientApiError).message);
            }
          }}
        >
          <Field label="Reviewer"><Input name="reviewerName" /></Field>
          <Field label="Rating" required>
            <Select name="rating" defaultValue="5">{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}</Select>
          </Field>
          <Field label="Date" required><Input name="reviewedAt" type="date" required /></Field>
          <Field label="Review text"><Textarea name="content" rows={3} /></Field>
          <Field label="Existing reply (if already answered)"><Textarea name="replyText" rows={2} /></Field>
          <div className="flex justify-end"><Button>Save review</Button></div>
        </form>
      </Modal>
    </span>
  );
}
