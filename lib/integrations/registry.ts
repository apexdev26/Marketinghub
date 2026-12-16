import { MAIL_PRESETS } from "./mail-presets";
/**
 * Catalogue of every external provider. The integrations settings UI and the
 * credential API are generated from this list. Each phase adds the provider
 * client (connect / refresh / sync) behind the same keys.
 */
export type CredentialField = { key: string; label: string; secret?: boolean; placeholder?: string; optional?: boolean; options?: { value: string; label: string }[] };

export type ProviderDef = {
  key: string;
  name: string;
  group: "Google" | "Meta" | "SEO data" | "AI" | "Other";
  auth: "oauth2" | "api_key" | "smtp" | "webhook" | "none";
  scope: "company" | "global";
  description: string;
  fields: CredentialField[];
  docs: string;
  phase: number;
};

export const PROVIDERS: ProviderDef[] = [
  // Google — OAuth app credentials (GOOGLE_CLIENT_ID/SECRET) live in env; each company connects its own account.
  { key: "google_analytics", name: "Google Analytics 4", group: "Google", auth: "oauth2", scope: "company", phase: 3, description: "Traffic, engagement, conversions per GA4 property.", docs: "https://developers.google.com/analytics/devguides/reporting/data/v1", fields: [{ key: "propertyIds", label: "GA4 property IDs (comma separated)", placeholder: "123456789", optional: true }] },
  { key: "google_search_console", name: "Google Search Console", group: "Google", auth: "oauth2", scope: "company", phase: 3, description: "Clicks, impressions, queries, indexing & URL inspection.", docs: "https://developers.google.com/webmaster-tools", fields: [{ key: "siteUrls", label: "Site URLs (comma separated)", placeholder: "sc-domain:example.com", optional: true }] },
  { key: "google_business_profile", name: "Google Business Profile", group: "Google", auth: "oauth2", scope: "company", phase: 3, description: "Locations, profile info, reviews and replies.", docs: "https://developers.google.com/my-business", fields: [{ key: "accountId", label: "Business account ID", optional: true }] },
  { key: "google_ads", name: "Google Ads", group: "Google", auth: "oauth2", scope: "company", phase: 4, description: "Campaign, ad group, keyword and search term performance (developer token in GOOGLE_ADS_DEVELOPER_TOKEN).", docs: "https://developers.google.com/google-ads/api/docs/start", fields: [] },
  { key: "pagespeed", name: "PageSpeed Insights", group: "Google", auth: "api_key", scope: "global", phase: 2, description: "Core Web Vitals, performance and mobile scores.", docs: "https://developers.google.com/speed/docs/insights/v5/get-started", fields: [{ key: "apiKey", label: "API key", secret: true }] },
  { key: "google_sheets", name: "Google Sheets export", group: "Google", auth: "oauth2", scope: "company", phase: 8, description: "Export reports to a new Google Sheet in the company's connected Google account (permission limited to files this app creates).", docs: "https://developers.google.com/sheets/api", fields: [] },
  // Meta
  { key: "meta_pages", name: "Facebook Pages (Graph API)", group: "Meta", auth: "oauth2", scope: "company", phase: 4, description: "Pages across Business Portfolios: posts, publishing, followers and engagement insights.", docs: "https://developers.facebook.com/docs/pages-api", fields: [] },
  { key: "meta_ads", name: "Meta Marketing API", group: "Meta", auth: "oauth2", scope: "company", phase: 4, description: "Ad accounts, campaigns, ad sets, ads, spend and leads.", docs: "https://developers.facebook.com/docs/marketing-apis", fields: [] },
  { key: "meta_ad_library", name: "Meta Ad Library", group: "Meta", auth: "api_key", scope: "global", phase: 5, description: "Public competitor ads (user access token of an identity-confirmed developer, generated with this platform's Meta app). Commercial ads are returned only if they ran in the EU; spend is published only for political/issue ads.", docs: "https://www.facebook.com/ads/library/api", fields: [{ key: "accessToken", label: "Access token", secret: true }] },
  // SEO
  { key: "ahrefs", name: "Ahrefs", group: "SEO data", auth: "api_key", scope: "global", phase: 8, description: "Domain metrics via API v3 (Domain Rating, organic keywords, traffic estimate, backlinks, referring domains) — “Refresh (Ahrefs)” on a competitor. Keyword and backlink exports can still be imported.", docs: "https://docs.ahrefs.com/", fields: [{ key: "apiKey", label: "API key", secret: true }] },
  { key: "semrush", name: "Semrush", group: "SEO data", auth: "api_key", scope: "global", phase: 8, description: "Domain metrics via the Semrush API (Authority Score, organic keywords, traffic estimate, backlinks, referring domains) — “Refresh (Semrush)” on a competitor. Keyword and backlink exports can still be imported.", docs: "https://developer.semrush.com/api/", fields: [{ key: "apiKey", label: "API key", secret: true }] },
  { key: "dataforseo", name: "DataForSEO", group: "SEO data", auth: "api_key", scope: "global", phase: 2, description: "SERP rankings, keyword data, competitor domain research (Labs), backlink checker (Backlinks API — separate subscription) and Google Ads Transparency Center data.", docs: "https://docs.dataforseo.com/", fields: [{ key: "login", label: "API login" }, { key: "password", label: "API password", secret: true }] },
  // AI
  { key: "openai", name: "OpenAI", group: "AI", auth: "api_key", scope: "global", phase: 6, description: "AI assistant drafts (Responses API) and ChatGPT-style answer tracking with web search (AEO).", docs: "https://platform.openai.com/docs", fields: [{ key: "apiKey", label: "API key", secret: true }, { key: "model", label: "Model", placeholder: "gpt-6.2-astra", optional: true }] },
  { key: "anthropic", name: "Anthropic Claude", group: "AI", auth: "api_key", scope: "global", phase: 6, description: "AI assistant drafts and Claude answer tracking with web search (AEO).", docs: "https://docs.anthropic.com/", fields: [{ key: "apiKey", label: "API key", secret: true }, { key: "model", label: "Model", placeholder: "claude-opus-5-5", optional: true }] },
  { key: "gemini", name: "Google Gemini", group: "AI", auth: "api_key", scope: "global", phase: 6, description: "AI assistant drafts and Gemini answer tracking grounded with Google Search (AEO).", docs: "https://ai.google.dev/gemini-api/docs", fields: [{ key: "apiKey", label: "API key", secret: true }, { key: "model", label: "Model", placeholder: "gemini-4-hydrogen", optional: true }] },
  { key: "perplexity", name: "Perplexity", group: "AI", auth: "api_key", scope: "global", phase: 6, description: "Perplexity answer tracking with cited sources (AEO).", docs: "https://docs.perplexity.ai/", fields: [{ key: "apiKey", label: "API key", secret: true }, { key: "model", label: "Model", placeholder: "sonar", optional: true }] },
  // Other
  { key: "smtp", name: "Email (SMTP)", group: "Other", auth: "smtp", scope: "global", phase: 1, description: "Password resets, invitations and emailed / scheduled reports. Saved here it takes precedence over the SMTP_* environment variables. Use “Send test” to check it.", docs: "https://nodemailer.com/smtp/", fields: [{ key: "service", label: "Mail service", optional: true, options: MAIL_PRESETS.map((p) => ({ value: p.key, label: p.label })) }, { key: "host", label: "Host" }, { key: "port", label: "Port", placeholder: "587" }, { key: "user", label: "Username", optional: true }, { key: "pass", label: "Password", secret: true, optional: true }, { key: "from", label: "From address", placeholder: "MarketingHub <no-reply@…>" }] },
  { key: "postmark", name: "Postmark", group: "Other", auth: "api_key", scope: "global", phase: 8, description: "Sends invitations, password resets and reports through the Postmark Email API (takes precedence over SMTP when saved). Use a Server API token; the From address must be a confirmed Sender Signature or on a verified domain.", docs: "https://postmarkapp.com/developer/api/email-api", fields: [{ key: "serverToken", label: "Server API token", secret: true }, { key: "from", label: "From address", placeholder: "Koda MarketingHub <no-reply@yourdomain.com>" }, { key: "messageStream", label: "Message stream", optional: true, placeholder: "outbound" }] },
  { key: "slack", name: "Slack notifications", group: "Other", auth: "webhook", scope: "global", phase: 8, description: "Posts alerts (negative reviews, lost backlinks, website errors, ranking changes, budget alerts, new competitor ads, AI-visibility changes, failed posts, reports) to one Slack channel via an incoming webhook.", docs: "https://api.slack.com/messaging/webhooks", fields: [{ key: "webhookUrl", label: "Incoming webhook URL", secret: true }] },
  { key: "zoho_crm", name: "Zoho CRM", group: "Other", auth: "oauth2", scope: "company", phase: 9, description: "Future module: sync leads and deals.", docs: "https://www.zoho.com/crm/developer/docs/api/v6/", fields: [] },
];

export const providerByKey = (key: string) => PROVIDERS.find((p) => p.key === key);
