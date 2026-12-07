import { z } from "zod";
import { withApi, parseBody, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const { page, pageSize, skip, take } = pageParams(sp, 15);
  const where = { userId: user.id, ...(sp.get("unread") === "1" ? { readAt: null } : {}) };
  const [items, total, unread] = await Promise.all([
    db.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
    db.notification.count({ where }),
    db.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return { items, total, unread, page, pageSize };
});

/** Mark notifications read: { ids: [...] } or { all: true } */
export const PATCH = withApi(async (req) => {
  const user = await requireUser();
  const { ids, all } = await parseBody(req, z.object({ ids: z.array(z.string()).optional(), all: z.boolean().optional() }));
  await db.notification.updateMany({
    where: { userId: user.id, readAt: null, ...(all ? {} : { id: { in: ids ?? [] } }) },
    data: { readAt: new Date() },
  });
  return { ok: true };
});
