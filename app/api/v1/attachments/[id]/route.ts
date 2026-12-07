import { withApi } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { assertTaskAccess } from "@/lib/services/tasks";
import { storage } from "@/lib/storage";
import { forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/services/audit";

type P = { id: string };

/** Streams the file after checking the user can access the parent task. */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const a = await db.taskAttachment.findUnique({ where: { id: params.id } });
  if (!a) throw notFound("File");
  await assertTaskAccess(user, a.taskId);
  const data = await storage().get(a.storageKey);
  const inline = req.nextUrl.searchParams.get("inline") === "1" && a.mimeType.startsWith("image/");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": a.mimeType,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(a.fileName)}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
});

export const DELETE = withApi<P>(async (_req, { params }) => {
  const user = await requireUser();
  const a = await db.taskAttachment.findUnique({ where: { id: params.id } });
  if (!a) throw notFound("File");
  const task = await assertTaskAccess(user, a.taskId);
  if (user.role === "MEMBER" && a.uploadedById !== user.id) throw forbidden("You can only delete files you uploaded");
  await db.taskAttachment.delete({ where: { id: a.id } });
  await storage().remove(a.storageKey);
  await audit({ userId: user.id, action: "task.attachment_delete", entityType: "Task", entityId: a.taskId, companyId: task.companyId, summary: `Deleted file ${a.fileName}` });
  return { ok: true };
});
