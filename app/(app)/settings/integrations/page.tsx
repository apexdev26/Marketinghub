import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listIntegrations } from "@/lib/services/integrations";
import { PROVIDERS } from "@/lib/integrations/registry";
import { db } from "@/lib/db";
import Link from "next/link";
import { Badge, Card, CardHeader, PageHeader, StatusBadge, buttonClass } from "@/components/ui";
import { ConnectButton, RemoveConnection, TestConnection } from "./connect";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Integrations" };

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ companyId?: string }> }) {
  const user = await requirePageUser();
  if (!can(user.role, "integration.view")) redirect("/dashboard");
  const { companyId } = await searchParams;
  const manage = can(user.role, "integration.manage");
  const [connections, companies] = await Promise.all([
    listIntegrations(user),
    db.company.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const groups = [...new Set(PROVIDERS.map((p) => p.group))];

  return (
    <>
      <PageHeader title="Integrations" description="Connect official APIs. Credentials are encrypted (AES-256-GCM) and never sent to the browser." />
      <div className="mb-6 flex gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-sm text-emerald-900">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" />
        <div>
          <p className="font-medium">Data integrity policy</p>
          <p className="mt-0.5 text-emerald-800">
            Metrics are only shown when retrieved from a connected API, entered manually, or explicitly labelled as estimates. Competitor ad spend is never shown as verified. See <code className="rounded bg-white/70 px-1">docs/INTEGRATIONS.md</code> for credential setup.
          </p>
        </div>
      </div>
      <div className="space-y-6">
        {groups.map((g) => (
          <Card key={g}>
            <CardHeader title={g} />
            <ul className="divide-y divide-line">
              {PROVIDERS.filter((p) => p.group === g).map((p) => {
                const conns = connections.filter((c) => c.provider === p.key);
                return (
                  <li key={p.key} className="px-5 py-4">
                    <div className="flex flex-col gap-3 md:flex-row md:items-start">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          {p.name}
                          <Badge>{p.auth === "oauth2" ? "OAuth 2.0" : p.auth === "api_key" ? "API key" : p.auth.toUpperCase()}</Badge>
                          <Badge tone={p.scope === "company" ? "indigo" : "slate"}>{p.scope === "company" ? "Per company" : "Global"}</Badge>
                          {p.phase > 8 && <Badge tone="amber">Planned module</Badge>}
                        </p>
                        <p className="mt-0.5 text-sm text-muted">{p.description}</p>
                        <a href={p.docs} target="_blank" rel="noreferrer noopener" className="text-xs text-brand-600 hover:underline">
                          API documentation
                        </a>
                      </div>
                      {["google_analytics", "google_search_console", "google_business_profile", "google_ads", "google_sheets"].includes(p.key) ? (
                        <Link href={`/settings/integrations/google${companyId ? `?companyId=${companyId}` : ""}`} className={buttonClass("secondary", "sm")}>
                          Connect with Google
                        </Link>
                      ) : ["meta_pages", "meta_ads"].includes(p.key) ? (
                        <Link href={`/settings/integrations/meta${companyId ? `?companyId=${companyId}` : ""}`} className={buttonClass("secondary", "sm")}>
                          Connect with Meta
                        </Link>
                      ) : (
                        manage && p.fields.length > 0 && <ConnectButton provider={p} companies={companies} defaultCompanyId={companyId} />
                      )}
                    </div>
                    {conns.length > 0 && (
                      <ul className="mt-3 space-y-2">
                        {conns.map((c) => (
                          <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-slate-50/60 px-3 py-2 text-xs">
                            <StatusBadge status={c.status} />
                            <span className="font-medium">{c.company?.name ?? "Global"}</span>
                            <span className="text-muted">{c.credentials.map((k) => `${k.key}: ${k.hint ?? "set"}`).join(" · ")}</span>
                            <span className="ml-auto text-muted">Updated {fmtDateTime(c.updatedAt)}</span>
                            {c.lastError && <span className="w-full text-rose-600">{c.lastError}</span>}
                            {manage && (p.key === "smtp" || p.key === "slack") && <TestConnection id={c.id} kind={p.key} />}
                            {manage && <RemoveConnection id={c.id} />}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
