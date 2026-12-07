import { withApi, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listActivity } from "@/lib/services/activity";
import { exportRows } from "@/lib/export";
import { parseDay } from "@/lib/utils";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const g = (k: string) => sp.get(k) || undefined;
  const f = {
    q: g("q"),
    companyId: g("companyId"),
    userId: g("userId"),
    entityType: g("entityType"),
    from: parseDay(g("from")),
    to: parseDay(g("to"), true),
  };
  const format = sp.get("format");
  if (format === "csv" || format === "xlsx") {
    const { items } = await listActivity(user, { ...f, take: 20000 });
    return exportRows(items, [
      { header: "Date & time", value: (a) => a.createdAt.toISOString() },
      { header: "User", value: (a) => a.user?.fullName ?? "System" },
      { header: "Action", value: (a) => a.action },
      { header: "Summary", value: (a) => a.summary },
      { header: "Company", value: (a) => a.company?.name },
      { header: "Project", value: (a) => a.project?.name },
      { header: "Previous value", value: (a) => (a.before ? JSON.stringify(a.before) : "") },
      { header: "Updated value", value: (a) => (a.after ? JSON.stringify(a.after) : "") },
    ], format, "audit-log");
  }
  const { page, pageSize, skip, take } = pageParams(sp, 25);
  return { ...(await listActivity(user, { ...f, skip, take })), page, pageSize };
});
