import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { companyWhere, getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { db } from "@/lib/db";
import { companyMeta } from "@/lib/meta/connections";
import { META_AUTH_ERRORS, metaConfigured, metaRedirectUri, type MetaAuthError } from "@/lib/meta/oauth";
import { META_PRODUCTS, type MetaProduct } from "@/lib/meta/endpoints";
import { Badge, Card, CardHeader, PageHeader, SourceBadge, StatusBadge } from "@/components/ui";
import { ParamSelect } from "@/components/google/controls";
import { MetaConnectForm, MetaDisconnectButton, MetaDiscoverButton } from "./meta-client";
import { fmtDate, fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Meta connections" };

export default async function MetaSettings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  if (!can(user.role, "integration.view")) redirect("/dashboard");
  const scope = await getScope(user);
  const companies = await db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } });
  const companyId = sp.companyId && companies.some((c) => c.id === sp.companyId) ? sp.companyId : ((await getActiveCompanyId(user)) ?? companies[0]?.id);
  const admin = can(user.role, "integration.manage");
  const m = companyId ? await companyMeta(user, companyId) : null;
  const configured = metaConfigured();
  const label = (p: string) => META_PRODUCTS[p as MetaProduct]?.label ?? p;

  return (
    <>
      <PageHeader breadcrumb={[{ label: "Integrations", href: "/settings/integrations" }, { label: "Meta" }]} title="Meta connections" description="Connect the client's Facebook login (or a Business Manager system user), then link the Facebook Pages and ad accounts that belong to the company." actions={<ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />} />

      {sp.error && (
        <div className="mb-5 flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {/* Only fixed texts — never echo the query string. */}
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {Object.hasOwn(META_AUTH_ERRORS, sp.error) ? META_AUTH_ERRORS[sp.error as MetaAuthError] : META_AUTH_ERRORS.failed}
        </div>
      )}
      {sp.connected !== undefined && !sp.error && (
        <div className="mb-5 flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>
            Meta connected{sp.connected ? `: ${sp.connected.split(",").map(label).join(", ")}` : " — but no product had the permissions it needs"}. Use <b>Find</b> below to link pages and ad accounts.
            {sp.missing && <> Not granted: {sp.missing.split(",").map(label).join(", ")} — allow those permissions on the Facebook dialog to include them.</>}
          </span>
        </div>
      )}

      {!configured && (
        <Card className="mb-6 border-amber-200 bg-amber-50/60 p-5 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-semibold">
            <Info className="size-4" /> Meta app not configured yet
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-amber-900/90">
            <li>developers.facebook.com → My Apps → create a <i>Business</i> app; add the <i>Facebook Login for Business</i> and <i>Marketing API</i> products.</li>
            <li>Valid OAuth redirect URI: <code className="rounded bg-white/80 px-1">{metaRedirectUri()}</code></li>
            <li>Request (App Review) the permissions pages_show_list, pages_read_engagement, read_insights, pages_manage_posts, business_management, ads_read.</li>
            <li>Set <code>META_APP_ID</code> and <code>META_APP_SECRET</code> in the server environment and restart.</li>
          </ol>
          <p className="mt-2">Until then, add <b>manual accounts</b> on the Social Media and Advertising pages — their numbers are labelled “Manual entry”.</p>
        </Card>
      )}

      {m && companyId && (
        <>
          {admin && (
            <Card className="mb-6">
              <CardHeader title="Connect a Meta login" description="Facebook Login tokens last about 60 days (you'll be reminded to reconnect); system-user tokens don't expire. Tokens are encrypted and never sent to the browser. Page tokens are fetched server-side when a page is linked." />
              <div className="p-5">
                <MetaConnectForm companyId={companyId} configured={configured} />
              </div>
            </Card>
          )}

          <div className="space-y-6">
            {(["pages", "ads"] as const).map((product) => {
              const integ = m.integrations.find((i) => i.product === product);
              return (
                <Card key={product}>
                  <CardHeader
                    title={META_PRODUCTS[product].label}
                    description={
                      integ ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={integ.status} /> {integ.externalAccount ?? "Meta login"}
                          {integ.tokenExpiresAt ? <span className={integ.tokenExpiresAt.getTime() - Date.now() < 7 * 864e5 ? "text-amber-700" : ""}>· token expires {fmtDate(integ.tokenExpiresAt)}</span> : <span>· token doesn't expire</span>}
                          {integ.lastError && <span className="text-rose-600">· {integ.lastError}</span>}
                        </span>
                      ) : (
                        "Not connected"
                      )
                    }
                    action={
                      admin &&
                      integ && (
                        <span className="flex gap-1">
                          <MetaDiscoverButton integrationId={integ.id} label={product === "pages" ? "Facebook Pages" : "ad accounts"} />
                          <MetaDisconnectButton integrationId={integ.id} label={META_PRODUCTS[product].label} />
                        </span>
                      )
                    }
                  />
                  {product === "pages" ? (
                    m.pages.filter((p) => p.source === "API").length ? (
                      <ul className="divide-y divide-line">
                        {m.pages.filter((p) => p.source === "API").map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                            <div className="min-w-0 flex-1">
                              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                {p.name} <Badge>{p.platform}</Badge> <SourceBadge source={p.source} />
                                {!p.integrationId ? <Badge tone="amber">disconnected — history kept, not updating</Badge> : !p.isActive && <Badge>inactive</Badge>}
                                {p.businessName && <span className="text-xs font-normal text-muted">Portfolio: {p.businessName}</span>}
                              </p>
                              <p className="text-xs text-muted">
                                {p.followers != null && `${p.followers.toLocaleString()} followers · `}Last sync {fmtDateTime(p.lastSyncedAt)}
                                {p.unavailableMetrics.length > 0 && <> · not provided by Meta: {p.unavailableMetrics.join(", ")}</>}
                                {p.lastError && <span className="text-rose-600"> · {p.lastError}</span>}
                              </p>
                            </div>
                            <Link href={`/social?accountId=${p.id}`} className="text-xs font-medium text-brand-600 hover:underline">Open report →</Link>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="px-5 py-4 text-sm text-muted">{integ ? "Connected — use “Find Facebook Pages” to link the client's pages." : "No pages linked."}</p>
                    )
                  ) : m.adAccounts.length ? (
                    <ul className="divide-y divide-line">
                      {m.adAccounts.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                              {a.name} <span className="text-xs font-normal text-muted">{a.source === "MANUAL" ? "manual" : a.externalId} · {a.currency}</span> <SourceBadge source={a.source} />
                              {a.source === "API" && !a.integrationId ? <Badge tone="amber">disconnected — history kept, not updating</Badge> : !a.isActive && <Badge>inactive</Badge>}
                            </p>
                            <p className="text-xs text-muted">Last sync {fmtDateTime(a.lastSyncedAt)}{a.lastError && <span className="text-rose-600"> · {a.lastError}</span>}</p>
                          </div>
                          <Link href={`/ads?accountId=${a.id}`} className="text-xs font-medium text-brand-600 hover:underline">Open report →</Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="px-5 py-4 text-sm text-muted">{integ ? "Connected — use “Find ad accounts” to link the client's ad account." : "No ad accounts linked."}</p>
                  )}
                </Card>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-muted">
            Instagram: business accounts linked to a page show up in <i>Find Facebook Pages</i>; API sync & publishing for Instagram is prepared but not enabled yet. Work with Instagram as a manual account on the <Link href="/social" className="text-brand-600 hover:underline">Social Media</Link> page meanwhile.
          </p>
        </>
      )}
    </>
  );
}
