import { withApi, pageParams } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listReviews } from "@/lib/google/reviews";
import { exportRows } from "@/lib/export";

export const GET = withApi(async (req) => {
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  const g = (k: string) => sp.get(k)?.replace(/\u0000/g, "") || undefined;
  const f = { companyId: g("companyId") === "all" ? undefined : g("companyId"), profileId: g("profileId"), rating: g("rating"), answered: g("answered"), assigneeId: g("assigneeId"), q: g("q"), pending: g("pending") };
  const format = sp.get("format");
  if (format === "csv" || format === "xlsx") {
    const { items } = await listReviews(user, { ...f, take: 20000 });
    return exportRows(items, [
      { header: "Company", value: (r) => r.profile.company.name },
      { header: "Location", value: (r) => r.profile.name },
      { header: "Reviewer", value: (r) => r.reviewerName },
      { header: "Rating", value: (r) => r.rating },
      { header: "Review", value: (r) => r.content },
      { header: "Date", value: (r) => r.reviewedAt },
      { header: "Reply", value: (r) => r.replyText },
      { header: "Replied", value: (r) => r.repliedAt },
      { header: "Assigned to", value: (r) => r.assignee?.fullName },
      { header: "Source", value: (r) => (r.source === "API" ? "Google API" : "Manual entry") },
    ], format, "reviews");
  }
  const { page, pageSize, skip, take } = pageParams(sp, 20);
  return { ...(await listReviews(user, { ...f, skip, take })), page, pageSize };
});
