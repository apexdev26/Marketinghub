// Official Google API endpoints. GOOGLE_API_BASE_OVERRIDE (testing only) routes every call to a mock server,
// e.g. http://localhost:3199 → http://localhost:3199/analyticsdata/v1beta/... Never set it in production.
const o = () => process.env.GOOGLE_API_BASE_OVERRIDE?.replace(/\/$/, "");

export const G = {
  get auth() { return o() ? `${o()}/o/oauth2/v2/auth` : "https://accounts.google.com/o/oauth2/v2/auth"; },
  get token() { return o() ? `${o()}/token` : "https://oauth2.googleapis.com/token"; },
  get revoke() { return o() ? `${o()}/revoke` : "https://oauth2.googleapis.com/revoke"; },
  get userinfo() { return o() ? `${o()}/userinfo` : "https://openidconnect.googleapis.com/v1/userinfo"; },
  get analyticsAdmin() { return o() ? `${o()}/analyticsadmin/v1beta` : "https://analyticsadmin.googleapis.com/v1beta"; },
  get analyticsData() { return o() ? `${o()}/analyticsdata/v1beta` : "https://analyticsdata.googleapis.com/v1beta"; },
  get webmasters() { return o() ? `${o()}/webmasters/v3` : "https://www.googleapis.com/webmasters/v3"; },
  get searchConsole() { return o() ? `${o()}/searchconsole/v1` : "https://searchconsole.googleapis.com/v1"; },
  get gbpAccounts() { return o() ? `${o()}/mybusinessaccountmanagement/v1` : "https://mybusinessaccountmanagement.googleapis.com/v1"; },
  get gbpInfo() { return o() ? `${o()}/mybusinessbusinessinformation/v1` : "https://mybusinessbusinessinformation.googleapis.com/v1"; },
  get gbpV4() { return o() ? `${o()}/mybusiness/v4` : "https://mybusiness.googleapis.com/v4"; },
  get sheets() { return o() ? `${o()}/sheets/v4` : "https://sheets.googleapis.com/v4"; },
  get ads() { return o() ? `${o()}/googleads/${GOOGLE_ADS_VERSION()}` : `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION()}`; },
};
export const GOOGLE_ADS_VERSION = () => process.env.GOOGLE_ADS_API_VERSION ?? "v21";

export const GOOGLE_PRODUCTS = {
  ga4: { provider: "google_analytics", label: "Google Analytics 4", scope: "https://www.googleapis.com/auth/analytics.readonly" },
  gsc: { provider: "google_search_console", label: "Search Console", scope: "https://www.googleapis.com/auth/webmasters.readonly" },
  gbp: { provider: "google_business_profile", label: "Business Profile", scope: "https://www.googleapis.com/auth/business.manage" },
  ads: { provider: "google_ads", label: "Google Ads", scope: "https://www.googleapis.com/auth/adwords" },
  // drive.file: the app can create spreadsheets and see only the files it created — nothing else in the Drive.
  sheets: { provider: "google_sheets", label: "Google Sheets", scope: "https://www.googleapis.com/auth/drive.file" },
} as const;
export type GoogleProduct = keyof typeof GOOGLE_PRODUCTS;
export const isGoogleProduct = (p: string): p is GoogleProduct => p in GOOGLE_PRODUCTS;
/** Kinds handled by the GA4/GSC/GBP source routes (Google Ads accounts live under /api/v1/ads). */
export type GoogleSourceKind = "ga4" | "gsc" | "gbp";
export const isGoogleSourceKind = (p: string): p is GoogleSourceKind => p === "ga4" || p === "gsc" || p === "gbp";
export const productOfProvider = (provider: string) => (Object.entries(GOOGLE_PRODUCTS).find(([, v]) => v.provider === provider)?.[0] ?? null) as GoogleProduct | null;
