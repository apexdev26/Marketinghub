import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { deleteSchedule, runScheduleNow, updateSchedule } from "@/lib/reports/schedules";
import { scheduleSchema } from "@/lib/reports/schemas";

type P = { id: string };

export const PATCH = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  const b = await parseBody(req, scheduleSchema.omit({ scopeType: true, companyId: true, scopeId: true }).partial());
  return updateSchedule(user, params.id, { ...b, sections: b.sections as never });
});

export const DELETE = withApi<P>(async (_req, { params }) => deleteSchedule(await requireUser(), params.id));

/** POST /report-schedules/:id?action=run — run now (generate + deliver for the last complete period). */
export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (req.nextUrl.searchParams.get("action") !== "run") throw notFound("Action");
  await rateLimit(`rsched:${user.id}`, 20, 60 * 60_000);
  return runScheduleNow(user, params.id);
});
