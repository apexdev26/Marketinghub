import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { createSchedule, listSchedules } from "@/lib/reports/schedules";
import { scheduleSchema } from "@/lib/reports/schemas";

/** GET /report-schedules · POST /report-schedules (managers) */
export const GET = withApi(async () => listSchedules(await requireUser()));

export const POST = withApi(async (req) => {
  const user = await requireUser();
  const b = await parseBody(req, scheduleSchema);
  return createSchedule(user, { ...b, sections: b.sections as never });
});
