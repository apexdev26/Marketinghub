import { withApi, parseForm } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { assertTaskAccess } from "@/lib/services/tasks";
import { ALLOWED_MIME, MAX_UPLOAD_BYTES, newKey, storage } from "@/lib/storage";
import { badRequest, forbidden } from "@/lib/errors";
import { audit } from "@/lib/services/audit";

export const POST = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser();
  const task = await assertTaskAccess(user, params.id);
  if (user.role === "MEMBER" && task.assigneeId !== user.id && task.createdById !== user.id) throw forbidden("You can only upload files to your own tasks");
  const form = await parseForm(req);
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (!files.length) throw badRequest("No files received");
  const created = [];
  for (const file of files.slice(0, 10)) {
    if (file.size > MAX_UPLOAD_BYTES) throw badRequest(`${file.name} is larger than 20 MB`);
    if (!ALLOWED_MIME.some((r) => r.test(file.type))) throw badRequest(`${file.name}: file type ${file.type || "unknown"} is not allowed`);
    const key = newKey(`tasks/${task.id}`, file.name);
    await storage().put(key, Buffer.from(await file.arrayBuffer()), file.type);
    created.push(
      await db.taskAttachment.create({
        data: { taskId: task.id, uploadedById: user.id, fileName: file.name.slice(0, 200), mimeType: file.type, size: file.size, storageKey: key },
      }),
    );
  }
  await db.taskActivity.create({ data: { taskId: task.id, userId: user.id, action: "uploaded files", toValue: created.map((c) => c.fileName).join(", ") } });
  await audit({ userId: user.id, action: "task.attachment_add", entityType: "Task", entityId: task.id, companyId: task.companyId, projectId: task.projectId, summary: `Uploaded ${created.length} file(s)` });
  return created;
});
