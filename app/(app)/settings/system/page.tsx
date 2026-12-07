import { redirect } from "next/navigation";
import { CheckCircle2, XCircle } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { systemStatus } from "@/lib/system";
import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from "@/components/ui";
import { RunJobButton } from "./run-job";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "System status" };
export const dynamic = "force-dynamic";

const mb = (b: number | null) => (b == null ? "—" : `${(b / 1048576).toFixed(1)} MB`);
const dur = (ms: number | null) => (ms == null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export default async function SystemPage() {
  const user = await requirePageUser();
  if (user.role !== "SUPER_ADMIN") redirect("/dashboard");
  const s = await systemStatus();
  const failing = s.config.filter((c) => !c.ok && c.critical).length;
  return (
    <>
      <PageHeader title="System status" description="Health, scheduled jobs and production-readiness checks. Monitors can poll /api/health." />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Version", s.version],
          ["Database", s.database.ok ? `OK · ${s.database.latencyMs} ms` : "Unreachable"],
          ["Database size", mb(s.database.sizeBytes)],
          ["Uptime", s.uptimeSec > 86400 ? `${Math.floor(s.uptimeSec / 86400)} d` : `${Math.floor(s.uptimeSec / 3600)} h ${Math.floor((s.uptimeSec % 3600) / 60)} min`],
          ["Active companies", s.counts.companies],
          ["Active users", s.counts.users],
          ["Tasks", s.counts.tasks.toLocaleString("en")],
          ["Signed-in sessions", s.counts.sessions],
        ].map(([k, v]) => (
          <Card key={String(k)} className="p-4">
            <p className="text-xs text-muted">{k}</p>
            <p className="mt-1 text-lg font-semibold">{v}</p>
          </Card>
        ))}
      </div>

      <Card className="mb-6">
        <CardHeader title="Production readiness" description={failing ? `${failing} critical item(s) need attention before going live.` : "All critical checks pass."} />
        <ul className="divide-y divide-line">
          {s.config.map((c) => (
            <li key={c.key} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              {c.ok ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <XCircle className={`size-4 shrink-0 ${c.critical ? "text-rose-600" : "text-amber-500"}`} />}
              <span className="min-w-0 flex-1">{c.label}</span>
              {!c.ok && <Badge tone={c.critical ? "red" : "amber"} className="shrink-0">{c.critical ? "critical" : "recommended"}</Badge>}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="mb-6">
        <CardHeader title="Scheduled jobs" description="Run by POST /api/cron/run (hourly; socialPublish every 5 minutes). Overlapping runs of the same job are skipped." />
        <Table>
          <thead><tr><Th>Job</Th><Th>Last run</Th><Th>Result</Th><Th>Duration</Th><Th>Last success</Th><Th>Failures 24 h</Th><Th /></tr></thead>
          <tbody>
            {s.jobs.map((j) => (
              <tr key={j.job}>
                <Td className="font-mono text-xs">{j.job}</Td>
                <Td className="whitespace-nowrap text-xs">{j.lastRunAt ? fmtDateTime(j.lastRunAt) : "never"}</Td>
                <Td className="max-w-[260px]">
                  {j.running ? <Badge tone="blue">running</Badge> : j.lastOk == null ? <Badge>—</Badge> : j.lastOk ? <Badge tone="green">ok</Badge> : <Badge tone="red">failed</Badge>}
                  {j.lastError && <span className="mt-0.5 block truncate text-xs text-rose-600" title={j.lastError}>{j.lastError}</span>}
                </Td>
                <Td className="text-xs">{dur(j.lastDurationMs)}</Td>
                <Td className="whitespace-nowrap text-xs">{j.lastSuccessAt ? fmtDateTime(j.lastSuccessAt) : "—"}{j.stale && <Badge tone="amber" className="ml-1">stale</Badge>}</Td>
                <Td className="text-xs">{j.failures24h || "—"}</Td>
                <Td><RunJobButton job={j.job} /></Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <Card>
        <CardHeader title="Two-factor adoption" />
        <Table>
          <thead><tr><Th>Role</Th><Th>Active users</Th><Th>2FA on</Th></tr></thead>
          <tbody>{s.twoFactor.map((r) => <tr key={r.role}><Td>{r.role.replace("_", " ").toLowerCase()}</Td><Td>{r.users}</Td><Td>{r.enabled} ({r.users ? Math.round((r.enabled / r.users) * 100) : 0}%)</Td></tr>)}</tbody>
        </Table>
      </Card>
      <p className="mt-4 text-xs text-muted">Node {s.node}. Secrets are never displayed — only whether they are configured.</p>
    </>
  );
}
