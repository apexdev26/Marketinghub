import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { listSchedules } from "@/lib/reports/schedules";
import { reportOptions } from "@/lib/reports/options";
import { categoryByKey } from "@/lib/reports/catalogue";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { NewSchedule, ScheduleActions } from "@/components/reports/forms";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Scheduled reports" };

const FREQ: Record<string, string> = { WEEKLY: "Weekly", MONTHLY: "Monthly", QUARTERLY: "Quarterly", YEARLY: "Yearly", CUSTOM: "Every N days" };

export default async function SchedulesPage() {
  const user = await requirePageUser();
  if (user.role === "MEMBER") redirect("/reports");
  const [list, o] = await Promise.all([listSchedules(user), reportOptions(user)]);
  return (
    <>
      <PageHeader breadcrumb={[{ label: "Reports", href: "/reports" }, { label: "Schedules" }]} title="Scheduled reports" description="Generated automatically after each period ends and emailed to the recipients. With an AI summary, the email waits for a manager to approve it." actions={<NewSchedule o={{ ...o, canAll: user.role === "SUPER_ADMIN" }} />} />
      <Card>
        {list.length ? (
          <Table>
            <thead><tr><Th>Schedule</Th><Th>Report</Th><Th>Frequency</Th><Th>Recipients</Th><Th>Next run</Th><Th>Last run</Th><Th /></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={s.isActive ? "" : "opacity-60"}>
                  <Td className="max-w-[220px]">
                    <span className="block truncate font-medium">{s.name}</span>
                    <span className="text-[11px] text-muted">{s.company?.name ?? "All companies"} · {s.scopeType} · by {s.createdBy.fullName}</span>
                  </Td>
                  <Td className="text-sm">{categoryByKey(s.type)?.label ?? s.type}{s.aiSummary && <Badge tone="indigo" className="ml-1">AI summary</Badge>}</Td>
                  <Td className="text-sm">{FREQ[s.frequency]}{s.frequency === "CUSTOM" && ` (${s.intervalDays})`} · {s.formats.join(", ").toUpperCase()}</Td>
                  <Td className="max-w-[200px] truncate text-xs" title={s.recipients.join(", ")}>{s.recipients.join(", ")}</Td>
                  <Td className="whitespace-nowrap text-xs">{s.isActive ? fmtDateTime(s.nextRunAt) : "paused"}</Td>
                  <Td className="whitespace-nowrap text-xs">
                    {s.lastRunAt ? fmtDateTime(s.lastRunAt) : "—"}
                    {s.reports[0] && <> · <Link className="text-brand-600 hover:underline" href={`/reports/${s.reports[0].id}`}>report</Link></>}
                    {s.lastError && <span className="block text-rose-600" title={s.lastError}>failed: {s.lastError.slice(0, 60)}</span>}
                  </Td>
                  <Td><ScheduleActions id={s.id} active={s.isActive} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={<CalendarClock className="size-5" />} title="No scheduled reports" description="Schedule weekly, monthly, quarterly, yearly or custom reports for your clients." />
        )}
      </Card>
    </>
  );
}
