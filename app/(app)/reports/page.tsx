import Link from "next/link";
import { FileBarChart } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { getActiveCompanyId } from "@/lib/context";
import { listReports } from "@/lib/reports/generate";
import { reportOptions } from "@/lib/reports/options";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { ReportBuilder } from "@/components/reports/forms";
import { fmtDate, fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Reports" };

const DELIVERY: Record<string, [string, "slate" | "green" | "amber" | "red" | "violet"]> = { NONE: ["—", "slate"], SENT: ["emailed", "green"], AWAITING_APPROVAL: ["waiting for summary approval", "violet"], FAILED: ["email failed", "red"] };

export default async function ReportsPage() {
  const user = await requirePageUser();
  const [o, reports, companyId] = await Promise.all([reportOptions(user), listReports(user, { take: 50 }), getActiveCompanyId(user)]);
  return (
    <>
      <PageHeader title="Reports" description="17 report types for companies, websites, projects, SEO campaigns, employees or all companies — any period, compared with the previous one. View here, export as PDF / Excel / CSV, or email." actions={user.role !== "MEMBER" && <LinkButton variant="secondary" href="/reports/schedules">Scheduled reports</LinkButton>} />
      <Card className="mb-6">
        <CardHeader title="New report" description="A report is a snapshot of the data at the time it's generated — re-generate it for fresh numbers." />
        <div className="p-5">{o.companies.length ? <ReportBuilder o={o} defaultCompanyId={companyId} /> : <p className="text-sm text-muted">No companies yet.</p>}</div>
      </Card>
      <Card>
        <CardHeader title="Recent reports" />
        {reports.length ? (
          <Table>
            <thead><tr><Th>Report</Th><Th>Period</Th><Th>Delivery</Th><Th>Created</Th></tr></thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id}>
                  <Td className="max-w-[420px]">
                    <Link href={`/reports/${r.id}`} className="block truncate font-medium hover:text-brand-600" title={r.title}>{r.title}</Link>
                    <span className="text-[11px] text-muted">{r.scopeType} · {r.createdBy?.fullName ?? "—"}{r.schedule && ` · schedule "${r.schedule.name}"`}{r.aiSummary && <> · <Badge tone="indigo">AI summary</Badge></>}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs">{fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}</Td>
                  <Td><Badge tone={DELIVERY[r.delivery]?.[1] ?? "slate"}>{DELIVERY[r.delivery]?.[0] ?? r.delivery}</Badge></Td>
                  <Td className="whitespace-nowrap text-xs">{fmtDateTime(r.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={<FileBarChart className="size-5" />} title="No reports yet" description="Generate one above." />
        )}
      </Card>
    </>
  );
}
