# Integrations — credentials you'll need

Credentials are entered by a Super Admin in **Settings → Integrations**. They are
encrypted with AES-256-GCM (`ENCRYPTION_KEY`) and are never returned to the
browser — only a masked hint (`••••1234`). Per-company providers are linked to a
company; global providers (AI, SEO data, SMTP) serve all companies.

**Data policy (enforced in every module):** each metric row stores `source` =
`API`, `MANUAL` or `ESTIMATE`, and the UI labels it. Nothing is fabricated when an
API returns no data; competitor ad spend is never shown as verified.

| Provider | Phase | What you need | Where to get it |
|---|---|---|---|
| Google Analytics 4 | 3 | OAuth app (`GOOGLE_CLIENT_ID/SECRET`) with *Google Analytics Data API* enabled; each company signs in with a Google account that has Viewer access to the property | Google Cloud Console → APIs & Services → Credentials (OAuth client, Web). Redirect URI: `{APP_URL}/api/v1/oauth/google/callback` |
| Google Search Console | 3 | Same OAuth app, *Search Console API* enabled; user needs property access | same |
| Google Business Profile | 3 | Same OAuth app; **Business Profile APIs require Google approval** (request access form) | developers.google.com/my-business |
| Google Ads | 4 | Developer token in `GOOGLE_ADS_DEVELOPER_TOKEN` (Basic access or higher) + the same Google OAuth app with *Google Ads API* enabled and the `adwords` scope; client accounts under an MCC are discovered automatically | Google Ads → Tools → API Center |
| PageSpeed Insights | 2 | API key (free) | Google Cloud Console → Credentials → API key |
| Meta Pages / Marketing API | 4 | Meta app (`META_APP_ID/SECRET`) with `pages_read_engagement`, `pages_manage_posts`, `ads_read`, `read_insights`; App Review for production | developers.facebook.com |
| Meta Ad Library | 5 | User access token of an identity-confirmed developer, generated with this platform's Meta app (or `META_AD_LIBRARY_TOKEN`) | facebook.com/ads/library/api |
| Ahrefs | 5 (exports) / later (API) | Nothing today — import Ahrefs organic-keyword and backlink exports on the competitor pages | ahrefs.com/api |
| Semrush | 5 (exports) / later (API) | Nothing today — import Semrush exports the same way | semrush.com/api |
| DataForSEO | 2, 5 | API login + password (pay-as-you-go); Backlinks API is a separate subscription. Also `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` env | dataforseo.com |
| OpenAI | 6 | API key (+ optional model, default `gpt-6.2-astra`) — or `OPENAI_API_KEY` | platform.openai.com |
| Anthropic | 6 | API key (+ optional model, default `claude-opus-5-5`) — or `ANTHROPIC_API_KEY` | console.anthropic.com |
| Google Gemini | 6 | API key (+ optional model, default `gemini-4-hydrogen`) — or `GEMINI_API_KEY` | aistudio.google.com |
| Perplexity | 6 | API key (+ optional model, default `sonar`) — or `PERPLEXITY_API_KEY`; AEO tracking only | perplexity.ai/settings/api |
| SMTP | 1 | Host, port, user, password, from address (or use `SMTP_*` env) | Your email provider (SES, SendGrid, Postmark, Google Workspace…) |
| Slack | 7 | Incoming webhook URL | api.slack.com/messaging/webhooks |

## Google (Phase 3) — step-by-step setup

1. **Google Cloud project** → APIs & Services → *Library*, enable: Google Analytics Admin API, Google Analytics
   Data API, Google Search Console API, My Business Account Management API, My Business Business Information
   API, and Google My Business API (v4, reviews). The Business Profile APIs are gated: submit Google's
   *GBP API access request* form first (approval can take days); GA4 and Search Console work immediately.
2. **OAuth consent screen**: External (or Internal for Workspace), add scopes
   `https://www.googleapis.com/auth/analytics.readonly`, `https://www.googleapis.com/auth/webmasters.readonly`,
   `https://www.googleapis.com/auth/business.manage`, plus `openid`/`email`. Add test users while unverified;
   publish & verify the app for production use (sensitive scopes).
3. **Credentials → OAuth client ID → Web application**. Authorised redirect URI:
   `{APP_URL}/api/v1/oauth/google/callback` (shown on the Google settings page). Put the ID/secret in
   `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` and restart.
4. In MarketingHub: **Settings → Integrations → Google**, pick the company, tick products, **Connect Google
   account**, sign in with an account that has access to the client's properties, then **Find …** and **Link**.
   The first sync backfills 90 days; afterwards the `googleSync` job keeps data fresh (GA4/GSC every 6 h,
   reviews every 2 h) — schedule `POST /api/cron/run` at least hourly.

Notes: GA4 users for a period are fetched live (exact, de-duplicated) and cached 30 min; Search Console data
lags 2–3 days; Google's API offers no site-wide index coverage report (use URL inspection + the audit crawler);
Business Profile photos/posts aren't managed here. Replies are only published after manager approval.

## Meta (Phase 4) — Facebook Pages & Meta Ads

1. **developers.facebook.com → My Apps → Create app → type *Business***. Add *Facebook Login for Business* and
   *Marketing API*. Valid OAuth redirect URI: `{APP_URL}/api/v1/oauth/meta/callback` (shown on the Meta settings
   page). Put the App ID / secret in `META_APP_ID` / `META_APP_SECRET` and restart.
2. **Permissions** (App Review + Business Verification for production): `pages_show_list`,
   `pages_read_engagement`, `read_insights`, `pages_manage_posts`, `business_management`, `ads_read`. In
   development mode only app roles (admins/developers/testers) can connect.
3. In MarketingHub: **Settings → Integrations → Meta**, pick the company, tick *Facebook Pages* and/or *Meta Ads*:
   - **Continue with Facebook** — the client (or your agency user with access) logs in; the token lasts ~60 days
     and Super Admins are reminded a week before it expires; or
   - **Use a system-user token** — Business Manager → Business settings → System users → *Generate token* for this
     app with the permissions above. It doesn't expire (recommended for agencies managing many portfolios).
4. **Find Facebook Pages / Find ad accounts → Link.** Pages from every Business Portfolio the login can access are
   listed; the Page token is fetched server-side. Publishing needs the *Create content* task on the page — pages
   where the login is read-only are flagged.
5. Schedule `POST /api/cron/run?job=socialPublish` every 5 minutes (publishing) and the hourly full run (syncs).

Notes: Meta Ads results use each ad set's own attribution setting (`use_unified_attribution_setting`, as in Ads
Manager) and include archived/deleted campaigns' spend. Large accounts are fetched in 30-day windows; if a report would
still exceed the paging cap the sync stops with a clear error rather than storing partial data. Video uploads are
limited to 100 MB. Approvals follow a four-eyes rule (a manager can't approve their own post while another reviewer
exists; Super Admins may, and it is logged as a self-approval). Scheduled posts more than `SOCIAL_MISSED_AFTER_HOURS`
(default 6) late are not published automatically — they return to *Approved* with a note. Page insights are reported by Meta in Pacific time; Meta has retired several Page metrics, so the app uses
whichever accepted metric exists and shows the rest as "not provided by Meta" (never estimated). Ads data is read
only — MarketingHub never changes campaigns or budgets. Instagram business accounts are discovered alongside their
page; Instagram publishing/insights will use the same publisher slot (use a manual account meanwhile).

## Google Ads (Phase 4)

1. Apply for a **developer token** in your Google Ads manager (MCC) account → Tools → API Center (Basic access is
   enough). Set `GOOGLE_ADS_DEVELOPER_TOKEN`.
2. In the Google Cloud project used above, enable **Google Ads API** and add the `https://www.googleapis.com/auth/adwords`
   scope to the consent screen.
3. **Settings → Integrations → Google**, tick *Google Ads*, connect, then **Find Google Ads accounts** — accounts the
   login can access directly and the client accounts of any manager account are listed (the MCC id is sent as
   `login-customer-id` automatically). Link the client's account; 90 days are backfilled, the last 7 days are
   re-synced every 3 hours (conversions are attributed late).

## Competitor intelligence (Phase 5)

**DataForSEO** (Settings → Integrations → DataForSEO, or `DATAFORSEO_LOGIN`/`DATAFORSEO_PASSWORD`) powers:

| Feature | Endpoint(s) | Cost note |
|---|---|---|
| Competitor/own-site overview | `dataforseo_labs/google/domain_rank_overview/live` + `backlinks/summary/live` | 2 requests per refresh |
| Ranked keywords (gap) | `dataforseo_labs/google/ranked_keywords/live` (top 1,000 by estimated traffic) | 1 request |
| Top pages | `dataforseo_labs/google/relevant_pages/live` (top 100) | 1 request |
| Backlink checker | `backlinks/summary`, `backlinks/backlinks` (1,000 links), `backlinks/referring_domains` (1,000), `backlinks/anchors` (100) | 4 requests per check |
| Google Ads Transparency Center | `serp/google/ads_search/live/advanced` (advertiser id or domain, up to 120 creatives) | 1 request per sync |
| Competitor SERP positions | captured from your existing rank checks | free |

Organic research uses the company's **Target country** as the location (else United States). Traffic numbers are
DataForSEO **estimates** and are labelled as such. Paid requests are manager-only and rate-limited.

**Meta Ad Library**: create the token with the same Meta app as `META_APP_ID` (calls carry `appsecret_proof`) from a
developer account that completed identity confirmation (facebook.com/ID). Add each competitor's **Facebook Page ID**
(from the Ad Library URL `view_all_page_id=…`) or search terms and optional countries. Meta's API returns ordinary
commercial ads **only if they were delivered in the EU**; spend/impressions exist only for political & issue ads (as
ranges). For other markets use the Ad Library link on the competitor page and record ads manually.

**Google Ads Transparency Center** has no official API; data comes through DataForSEO's ads_search endpoint (creative
preview, format, first/last shown — no text, no spend). Add the advertiser id (`AR…` from the Transparency Center
URL) for exact results, otherwise the competitor's domain is searched.

**Without any provider**: enter metrics copied from Ahrefs/Semrush/Moz, import keyword and backlink exports, scan
websites with the built-in crawler (no provider needed) and record ads by hand — everything is labelled manual.

## AI assistant & AEO (Phase 6)

**AI Assistant** — add at least one of Anthropic, OpenAI or Gemini (Settings → Integrations, or the `*_API_KEY`
env vars). The model field is optional; defaults are `claude-opus-5-5`, `gpt-6.2-astra` and `gemini-4-hydrogen`.
Claude requests use the official Anthropic SDK with effort `medium` and Anthropic's server-side refusal fallback
(`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) enabled. Keys never reach the browser. Each draft
costs one request (up to ~8k output tokens); generation is rate-limited to 60 per user per hour.

**AEO Visibility** — each engine check is one request to that vendor:

| Engine | How it's checked | Needs |
|---|---|---|
| ChatGPT | OpenAI Responses API with the `web_search` tool (an API approximation of ChatGPT with search) | OpenAI key |
| Claude | Messages API with `web_search_20260209` | Anthropic key |
| Gemini | `generateContent` grounded with `google_search` | Gemini key |
| Perplexity | Sonar API (`/v1/sonar`) | Perplexity key |
| Google AI Overviews | DataForSEO `serp/google/organic/live/advanced` with `load_async_ai_overview` (Overview shown only for some queries) | DataForSEO |
| Google AI Mode | DataForSEO `serp/google/ai_mode/live/advanced` (not available in every country) | DataForSEO |
| Microsoft Copilot | No public answer API — paste results manually | — |

Answers from APIs can differ from the consumer apps and between runs; every result records provider and model.
Checks run on demand (managers) and weekly for active questions (`aeoTracking`, ≤ 25 questions per hourly run,
interval `AEO_CHECK_DAYS`, default 7). Without any keys, AEO still works with manual results.

## Email, Slack, Ahrefs, Semrush, Google Sheets

**Email (SMTP)** — Settings → Integrations → Email (SMTP): host, port (465 = TLS), username, password, from address.
Saved there it takes precedence over the `SMTP_*` environment variables. **Send test** emails your own address and
marks the connection connected or shows the server's error. Used for password resets, invitations and reports.

**Slack** — create an *Incoming Webhook* in your Slack workspace (api.slack.com → Your apps → Incoming Webhooks →
choose a channel) and paste the `https://hooks.slack.com/services/…` URL in Settings → Integrations → Slack (or set
`SLACK_WEBHOOK_URL`). Only real Slack webhook URLs are accepted. These alerts are posted (one message per alert, even
if several people were notified in the app): negative reviews, lost backlinks, website errors, ranking changes,
ad budget alerts, new competitor ads, AI-visibility changes, failed social posts, scheduled reports generated / failed.
They are sent by the `slackAlerts` job (every 5 minutes with the provided scheduler, ≤ 20 messages per run).

**Ahrefs** (API v3, Enterprise/API plan) and **Semrush** (API units) — paste the API key in Settings → Integrations
(or `AHREFS_API_KEY` / `SEMRUSH_API_KEY`). A competitor's Overview then shows **Refresh (Ahrefs)** / **Refresh
(Semrush)** next to DataForSEO. Stored per provider ("Ahrefs API", "Semrush API"), source API:

| Provider | Calls (per refresh) | Metrics |
|---|---|---|
| Ahrefs | `site-explorer/domain-rating`, `/metrics`, `/backlinks-stats` (Bearer key, today's date) | Domain Rating (0–100, whole number), organic keywords, top-3 keywords, organic traffic estimate, traffic value (USD, from cents), live backlinks, live referring domains |
| Semrush | `domain_rank` (database from the company's target country, default `us`) and `backlinks_overview` | Organic keywords, organic traffic estimate, organic cost, Authority Score (0–100), backlinks, referring domains |

Traffic and traffic value are always shown as provider estimates. A domain a provider has no data for is stored as
"no data", never as zeros. Keyword and top-page lists still come from DataForSEO or an export import.

**Google Sheets** — Settings → Integrations → Google → tick **Google Sheets (report export)** when connecting the
company's Google account. The permission requested is `drive.file`: MarketingHub can create spreadsheets and see only
the files it created, nothing else in the Drive. A manager then uses **Google Sheets** on a single-company report: a new
spreadsheet (Summary + one sheet per table) is created in that account and opened; values are written as plain values
(never formulas). Multi-company reports are downloaded as Excel instead.

## Reports & email (Phase 7)

Emailed and scheduled reports use the `SMTP_*` environment variables (`SMTP_HOST`, `SMTP_PORT` — 465 uses TLS,
`SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). Without `SMTP_HOST` emails are printed to the server console. Each recipient
gets their own email with the chosen attachments (PDF / Excel / CSV), so check your provider's attachment size limit
for large "complete" reports. AI executive summaries need one of the AI writers above and a manager's approval.

## Phase 2 providers in use

- **PageSpeed Insights** — used for page tests and the homepage check in every audit. It works without a
  key, but Google's shared keyless quota is small and frequently exhausted ("Quota exceeded"); add a free
  API key (Google Cloud → APIs & Services → enable *PageSpeed Insights API* → Credentials → API key).
- **DataForSEO** — endpoints used: `keywords_data/google_ads/search_volume/live` (volume, CPC,
  competition), `dataforseo_labs/google/bulk_keyword_difficulty/live`, `dataforseo_labs/google/keyword_suggestions/live`
  and `serp/google/organic/live/regular` (rank checks, top 100). Pay-as-you-go; each rank check is one SERP
  request. Until it is configured, keyword metrics/ranks are entered manually and labelled *Manual entry*.
- **Built-in crawler & link verifier** — no credentials. Identifies itself as `MarketingHubBot/1.0`,
  respects robots.txt, and refuses private/internal addresses unless `ALLOW_PRIVATE_FETCH=true`.

## Connection lifecycle

`NOT_CONFIGURED → CONNECTED → (EXPIRED | ERROR) → CONNECTED`. OAuth tokens are
stored encrypted with their expiry; the sync job refreshes them before use and
marks the connection `EXPIRED` when refresh fails, notifying admins. API calls go
through a shared retry helper (exponential backoff on 429/5xx) that honours each
provider's rate limits.

## Manual fallback

Where an API is unavailable (no access, plan limits, or a platform with no API —
e.g. AI answer engines without an official visibility API), every module accepts
manual entries recorded with `source = MANUAL` and the entering user.
