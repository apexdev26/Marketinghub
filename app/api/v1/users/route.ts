import { withApi, parseBody, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { userSchema } from "@/lib/validation";
import { createUser, listUsers } from "@/lib/services/users";
import { exportRows } from "@/lib/export";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const opts = { q: sp.get("q") || undefined, role: sp.get("role") || undefined, status: sp.get("status") || undefined, companyId: sp.get("companyId") || undefined };
  const format = sp.get("format");
  if (format === "csv" || format === "xlsx") {
    const { items } = await listUsers(user, { ...opts, take: 10000 });
    return exportRows(items, [
      { header: "Name", value: (u) => u.fullName },
      { header: "Email", value: (u) => u.email },
      { header: "Role", value: (u) => u.role },
      { header: "Designation", value: (u) => u.designation },
      { header: "Department", value: (u) => u.department },
      { header: "Phone", value: (u) => u.phone },
      { header: "Manager", value: (u) => u.reportingManager?.fullName },
      { header: "Companies", value: (u) => u.companyMemberships.map((m) => m.company.name).join("; ") },
      { header: "Joined", value: (u) => u.joiningDate },
      { header: "Active", value: (u) => (u.isActive ? "Yes" : "No") },
    ], format, "users");
  }
  const { page, pageSize, skip, take } = pageParams(sp);
  return { ...(await listUsers(user, { ...opts, skip, take })), page, pageSize };
});

export const POST = withApi(async (req) => {
  const user = await requireUser("user.manage");
  const u = await createUser(user, await parseBody(req, userSchema));
  return { id: u.id };
});
