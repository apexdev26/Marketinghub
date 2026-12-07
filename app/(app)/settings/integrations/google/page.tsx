import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { companyWhere, getScope } from "@/lib/auth/scope";
import { getActiveCompanyId } from "@/lib/context";
import { db } from "@/lib/db";
import { companyGoogle } from "@/lib/google/connections";
import { googleConfigured, redirectUri } from "@/lib/google/oauth";
import { GOOGLE_PRODUCTS, type GoogleProduct, type GoogleSourceKind } from "@/lib/google/endpoints";
import { googleAdsReady } from "@/lib/google/ads";
import { formatCustomerId } from "@/lib/ads/mappers";
import { Badge, Card, CardHeader, PageHeader, SourceBadge, StatusBadge } from "@/components/ui";
import { ParamSelect } from "@/components/google/controls";
import { AddManualSource, ConnectForm, DisconnectButton, DiscoverButton, SourceActions, WebsiteSelect } from "./google-client";
import { fmtDateTime } from "@/lib/utils";

export const metadata = { title: "Google connections" };

export default async function GoogleSettings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  if (!can(user.role, "integration.view")) redirect("/dashboard");
  const scope = await getScope(user);
  const companies = await db.company.findMany({ where: companyWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } });
  const companyId = sp.companyId && companies.some((c) => c.id === sp.companyId) ? sp.companyId : ((await getActiveCompanyId(user)) ?? companies[0]?.id);
  const admin = can(user.role, "integration.manage");
  const g = companyId ? await companyGoogle(user, companyId) : null;
  const configured = googleConfigured();
  const sections: { product: GoogleSourceKind; title: string; noun: string }[] = [
    { product: "ga4", title: "Google Analytics 4", noun: "GA4 properties" },
    { product: "gsc", title: "Search Console", noun: "Search Console sites" },
    { product: "gbp", title: "Business Profile", noun: "Business Profile locations" },
  ];

  return (
    <>
      <PageHeader breadcrumb={[{ label: "Integrations", href: "/settings/integrations" }, { label: "Google" }]} title="Google connections" description="Connect each client's Google account (OAuth 2.0), then link the properties, sites and locations that belong to the company." actions={<ParamSelect name="companyId" value={companyId} label="Company" options={companies.map((c) => ({ value: c.id, label: c.name }))} />} />

      {sp.error && (
        <div className="mb-5 flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {sp.error}
        </div>
      )}
      {sp.connected !== undefined && !sp.error && (
        <div className="mb-5 flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>
            Google connected{sp.connected ? `: ${sp.connected.split(",").map((p) => GOOGLE_PRODUCTS[p as GoogleProduct]?.label ?? p).join(", ")}` : ""}. Now use <b>Find</b> below to link properties.
            {sp.missing && <> Not granted: {sp.missing.split(",").map((p) => GOOGLE_PRODUCTS[p as GoogleProduct]?.label ?? p).join(", ")} — tick them on Google's consent screen to include them.</>}
          </span>
        </div>
      )}

      {!configured && (
        <Card className="mb-6 border-amber-200 bg-amber-50/60 p-5 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-semibold">
            <Info className="size-4" /> Google OAuth app not configured yet
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-amber-900/90">
            <li>Google Cloud Console → APIs &amp; Services → enable <i>Google Analytics Admin API</i>, <i>Google Analytics Data API</i>, <i>Google Search Console API</i>, <i>My Business Account Management API</i>, <i>My Business Business Information API</i> (Business Profile APIs require an access request to Google) and <i>Google Ads API</i>.</li>
            <li>OAuth consent screen → add scopes analytics.readonly, webmasters.readonly, business.manage, adwords.</li>
            <li>Credentials → OAuth client ID (Web application) with redirect URI <code className="rounded bg-white/80 px-1">{redirectUri()}</code></li>
            <li>Set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in the server environment and restart.</li>
          </ol>
          <p className="mt-2">Until then, you can add <b>manual sources</b> below and import data by CSV — it is labelled “Manual entry”.</p>
        </Card>
      )}

      {g && companyId && (
        <>
          {admin && (
            <Card className="mb-6">
              <CardHeader title="Connect a Google account" description="Use the client's Google login (or one with access to their properties). Tokens are encrypted; MarketingHub only requests read access for Analytics & Search Console." action={<AddManualSource companyId={companyId} websites={g.websites} />} />
              <div className="p-5">
                <ConnectForm companyId={companyId} configured={configured} adsReady={googleAdsReady()} />
              </div>
            </Card>
          )}

          <div className="space-y-6">
            {sections.map((s) => {
              const integ = g.integrations.find((i) => i.product === s.product);
              const sources = s.product === "ga4" ? g.ga4 : s.product === "gsc" ? g.gsc : g.gbp;
              return (
                <Card key={s.product}>
                  <CardHeader
                    title={s.title}
                    description={integ ? <span className="flex flex-wrap items-center gap-2"><StatusBadge status={integ.status} /> {integ.externalAccount ?? "Google account"} {integ.lastError && <span className="text-rose-600">· {integ.lastError}</span>}</span> : "Not connected"}
                    action={
                      admin &&
                      integ && (
                        <span className="flex gap-1">
                          <DiscoverButton integrationId={integ.id} websites={g.websites} label={s.noun} />
                          <DisconnectButton integrationId={integ.id} label={s.title} />
                        </span>
                      )
                    }
                  />
                  {sources.length ? (
                    <ul className="divide-y divide-line">
                      {sources.map((src) => {
                        const any = src as Record<string, unknown> & { id: string; source: "API" | "MANUAL"; integrationId: string | null; isActive: boolean; lastSyncedAt: Date | null; lastError: string | null };
                        const name = s.product === "ga4" ? `${any.displayName} (${String(any.propertyId).startsWith("manual-") ? "manual" : `property ${any.propertyId}`})` : s.product === "gsc" ? String(any.siteUrl) : `${any.name}${any.address ? ` — ${any.address}` : ""}`;
                        return (
                          <li key={any.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                            <div className="min-w-0 flex-1">
                              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                {name} <SourceBadge source={any.source} /> {any.source === "API" && !any.integrationId ? <Badge tone="amber">disconnected — history kept, not updating</Badge> : !any.isActive && <Badge>inactive</Badge>}
                              </p>
                              <p className="text-xs text-muted">
                                {any.integrationId ? `Last sync ${fmtDateTime(any.lastSyncedAt)}` : any.source === "MANUAL" ? `Manual · last import ${fmtDateTime(any.lastSyncedAt)}` : "Not syncing (connection removed)"}
                                {any.lastError && <span className="text-rose-600"> · {any.lastError}</span>}
                              </p>
                            </div>
                            {s.product !== "gbp" && <WebsiteSelect kind={s.product} id={any.id} value={(any.websiteId as string | null) ?? null} websites={g.websites} disabled={user.role === "MEMBER"} />}
                            <SourceActions kind={s.product} id={any.id} manual={any.source === "MANUAL"} connected={!!any.integrationId && any.isActive} canManage={user.role !== "MEMBER"} canAdmin={admin} />
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="px-5 py-4 text-sm text-muted">{integ ? `Connected — use “Find ${s.noun}” to link one.` : "No sources yet."}</p>
                  )}
                </Card>
              );
            })}
          </div>
          <GoogleAdsCard integ={g.integrations.find((i) => i.product === "ads")} accounts={g.ads} admin={admin} websites={g.websites} ready={googleAdsReady()} />
          <p className="mt-4 text-xs text-muted">
            Reports: <Link className="text-brand-600 hover:underline" href="/google/analytics">Analytics</Link> · <Link className="text-brand-600 hover:underline" href="/google/search-console">Search Console</Link> · <Link className="text-brand-600 hover:underline" href="/google/business">Business Profile & reviews</Link> · <Link className="text-brand-600 hover:underline" href="/ads">Advertising</Link>
          </p>
        </>
      )}
    </>
  );
}

function GoogleAdsCard({ integ, accounts, admin, websites, ready }: { integ?: { id: string; status: string; externalAccount: string | null; lastError: string | null }; accounts: { id: string; name: string; externalId: string; currency: string; loginCustomerId: string | null; source: "API" | "MANUAL" | "ESTIMATE"; integrationId: string | null; isActive: boolean; lastSyncedAt: Date | null; lastError: string | null }[]; admin: boolean; websites: { id: string; name: string; url: string }[]; ready: boolean }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Google Ads"
        description={integ ? <span className="flex flex-wrap items-center gap-2"><StatusBadge status={integ.status} /> {integ.externalAccount ?? "Google account"} {integ.lastError && <span className="text-rose-600">· {integ.lastError}</span>}</span> : "Not connected — tick Google Ads when connecting the Google account"}
        action={admin && integ && (
          <span className="flex gap-1">
            {ready && <DiscoverButton integrationId={integ.id} websites={websites} label="Google Ads accounts" />}
            <DisconnectButton integrationId={integ.id} label="Google Ads" />
          </span>
        )}
      />
      {!ready && <p className="border-b border-line bg-amber-50/60 px-5 py-3 text-sm text-amber-900">Set <code>GOOGLE_ADS_DEVELOPER_TOKEN</code> (Google Ads manager account → Tools → API Center) on the server to list and sync ad accounts.</p>}
      {accounts.length ? (
        <ul className="divide-y divide-line">
          {accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {a.name} <span className="text-xs font-normal text-muted">{a.source === "MANUAL" ? "manual" : formatCustomerId(a.externalId)} · {a.currency}{a.loginCustomerId ? ` · via MCC ${formatCustomerId(a.loginCustomerId)}` : ""}</span> <SourceBadge source={a.source} />
                  {a.source === "API" && !a.integrationId ? <Badge tone="amber">disconnected — history kept, not updating</Badge> : !a.isActive && <Badge>inactive</Badge>}
                </p>
                <p className="text-xs text-muted">Last sync {fmtDateTime(a.lastSyncedAt)}{a.lastError && <span className="text-rose-600"> · {a.lastError}</span>}</p>
              </div>
              <Link href={`/ads?accountId=${a.id}`} className="text-xs font-medium text-brand-600 hover:underline">Open report →</Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-muted">{integ ? "Connected — use “Find Google Ads accounts” to link the client's account." : "No Google Ads accounts linked."}</p>
      )}
    </Card>
  );
}