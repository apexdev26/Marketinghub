# REST API (v1)

All endpoints are under `/api/v1`, JSON in/out, authenticated by the `mh_session`
httpOnly cookie (obtained from `POST /auth/login`). Errors: `{ "error": string, "details"?: object }`
with status 400/401/403/404/409/422/429/500 (a 500 also carries `ref`, the id of the logged error). State-changing
requests must come from the app's own origin (`Origin` header checked). Rate limits are shared across instances. List endpoints accept `page`, `pageSize` (≤100)
and return `{ items, total, page, pageSize }`. Exports: add `format=csv|xlsx`.

| Method & path | Who | Purpose |
|---|---|---|
| `POST /auth/login` | public | `{email, password}` → sets session cookie, or `{twoFactor: true, ticket}` when 2FA is on (ticket valid 5 min) |
| `POST /auth/login/2fa` | public | `{ticket, code}` — authenticator code or recovery code → sets session cookie (8 attempts / 15 min per account) |
| `POST /auth/logout` | any | Ends session |
| `POST /auth/forgot-password` | public | `{email}` → emails reset link |
| `POST /auth/reset-password` | public | `{token, password}` |
| `POST /auth/verify-email` · `PUT` | public · self | Verify token · resend verification |
| `GET/PATCH/PUT /me` | self | Profile · update profile · change password (signs out other sessions) |
| `GET /me/security` | self | 2FA status, recovery codes left, active sessions (`current` marks this one) |
| `POST /me/security?action=2fa-setup {password}` · `2fa-enable {code}` · `2fa-disable {password, code}` · `2fa-recovery {password, code}` · `revoke {sessionId}` · `revoke-others` | self | Two-factor setup (secret + QR) · turn on (returns 10 recovery codes once) · turn off · new recovery codes · sign out sessions |
| `GET/POST /companies` | all · admin | List (`q`) · create |
| `GET/PATCH/DELETE /companies/:id` | scoped · manager+ · admin | Read · update · archive |
| `PUT /companies/:id/members` | manager+ | `{userIds}` replace team |
| `GET/POST /companies/:id/websites` | scoped · manager+ | List · add website |
| `PATCH/DELETE /websites/:id` | manager+ | Update · remove |
| `GET/POST /projects` | scoped · manager+ | List (`q,companyId,status`) · create (with `assigneeIds`) |
| `GET/PATCH/DELETE /projects/:id` | scoped · manager+ | Read · update · archive |
| `GET/POST /tasks` | scoped | List (`q,status,priority,companyId,projectId,assigneeId,category,view=mine|overdue|review,sort`) · create |
| `GET/PATCH/DELETE /tasks/:id` | scoped | Read (with comments, files, history) · update (members: status/progress/hours only) · delete (manager+) |
| `POST /tasks/:id/review` | manager+ | `{decision: APPROVE|REJECT, note}` |
| `POST /tasks/:id/comments` | scoped | `{body, isWorkNote}` |
| `POST /tasks/:id/attachments` | owner/manager | multipart `files` (≤10 files, 20 MB each, allow-listed types) |
| `GET/DELETE /attachments/:id` | scoped | Download (`?inline=1` for images) · delete |
| `GET/POST /users` | scoped · admin | List (`q,role,status,companyId`) · create/invite |
| `GET/PATCH /users/:id` | scoped · admin | Profile + stats · update |
| `POST /users/:id?action=reset-2fa` · `?action=sign-out` | Super Admin | Turn off a locked-out user's 2FA (signs them out) · end all their sessions |
| `GET/PATCH /notifications` | self | List (`unread=1`) · mark read `{ids}` or `{all:true}` |
| `GET /activity` | scoped | Audit log (`q,companyId,userId,entityType,from,to`) |
| `GET/POST /integrations` | manager+ · admin | Providers + connections (no secrets) · save encrypted credentials |
| `DELETE /integrations/:id` | admin | Remove connection |
| `GET /lookup` | all | Dropdown options (`companyId` → projects, websites, members) |
| `GET/POST /seo/:resource` | scoped | `resource` = `keywords` · `backlinks` · `guest-posts` · `guest-sites` · `citations` · `pages`. List (`q`, `companyId`, field filters, `status`, `view`, `sort`, `dir`, `format=csv|xlsx`; returns `statusCounts`) · create |
| `GET/PATCH/DELETE /seo/:resource/:id` | scoped (delete: manager+) | Read · update (members: own/unassigned records only) · delete |
| `GET/POST /seo/:resource/import` | scoped | CSV template · multipart import (`file`, `companyId`, `websiteId?`, `projectId?`, `dryRun=1`) |
| `POST /seo/pages/:id/analyze` · `/pagespeed` `{strategy}` · `/checklist` `{items}` | scoped | Live on-page analysis · PageSpeed Insights · checklist ticks |
| `GET/POST /seo/keywords/:id/rankings` | scoped | Rank history · record manual rank `{position, date, url}` |
| `POST /seo/keywords/bulk/enrich` · `/check-ranks` · `/add-many`; `GET /seo/keywords/bulk/suggest` | scoped | DataForSEO metrics, live SERP ranks, add suggestions, keyword ideas |
| `POST /seo/backlinks/:id/verify` · `/seo/backlinks/bulk/verify` `{ids}`; `GET/POST /seo/backlinks/:id/screenshot` | scoped | Live link verification · screenshot |
| `POST /seo/guest-posts/:id/verify` | scoped | Verify backlink in published article |
| `GET/POST /audits` | scoped | List (`companyId`, `websiteId`, `compare=a,b`) · start `{websiteId, maxPages}` |
| `GET /audits/:id` | scoped | Audit + issue counts; `type=` issues of a type; `pages=1` crawled pages |
| `GET /audits/:id/export` · `POST /audits/:id/import-pages` | scoped | Issues / crawled pages (CSV/XLSX) · add crawled pages to inventory |
| `PUT /websites/:id/audit-schedule` | manager+ | `{frequency: NONE|WEEKLY|MONTHLY, maxPages}` |
| `GET /oauth/google/start?companyId&products=ga4,gsc,gbp,ads` · `GET /oauth/google/callback` | admin | Google OAuth (PKCE, signed state); `ads` = Google Ads |
| `GET /google/companies/:companyId` | scoped | Google connections + linked GA4 / GSC / GBP sources |
| `GET /google/connections/:id/discover` · `POST …/link {externalId, websiteId?}` · `POST …/disconnect` | admin | Discover, link, revoke |
| `POST /google/sources/ga4\|gsc\|gbp` | manager+ | Create manual source / manual Business Profile |
| `PATCH/DELETE /google/sources/:kind/:id` | manager+ · admin | Website link / description (GBP) · unlink & delete data |
| `GET /google/sources/ga4\|gsc/:id/report?range&from&to` | scoped | Aggregated report with previous period |
| `POST /google/sources/:kind/:id/sync` · `/import` (manual CSV) · `/inspect {url}` (GSC) · `/reviews` (manual GBP review) | scoped | Actions |
| `GET /google/reviews` | scoped | Reviews (`companyId, profileId, rating, answered, assigneeId, pending, q, format`) |
| `POST /google/reviews/:reviewId/assign\|draft\|submit` · `POST /google/reviews/:replyId/approve\|reject\|publish\|posted` | scoped (approve: manager+) | Reply workflow |
| `GET /oauth/meta/start?companyId&products=pages,ads` · `GET /oauth/meta/callback` | admin | Facebook Login (signed state, long-lived token) |
| `POST /meta/token` | admin | `{companyId, products[], token}` — connect with a system-user token (verified via `debug_token`) |
| `GET /meta/companies/:companyId` | manager+ | Meta connections, pages and ad accounts (no secrets) |
| `GET /meta/connections/:id/discover` · `POST …/link {externalId}` · `POST …/disconnect` | admin | Discover pages / ad accounts across portfolios, link, revoke |
| `GET/POST /social/accounts` | scoped · manager+ | Accounts in scope (no tokens) · create manual account `{companyId, platform, name, url}` |
| `PATCH/DELETE /social/accounts/:id` | manager+ (API pages: admin) | Update · remove with its posts/metrics |
| `GET /social/accounts/:id/report?range&from&to` · `POST …/sync` · `POST …/import` | scoped · manager+ | Page report · sync now · manual CSV (`file`, `dryRun=1`) |
| `GET/POST /social/posts` | scoped | Calendar (`companyId, accountId, status=a,b, assigneeId=me|none|id, origin, from, to, q`) · create draft |
| `GET/PATCH/DELETE /social/posts/:id` | scoped | Read · edit (rules: frozen while pending; members own drafts only; content edits reset approval) · delete (`?remote=1` also deletes on Facebook, manager) |
| `POST /social/posts/:id/submit\|withdraw\|approve\|reject\|publish\|unschedule\|mark-published\|metrics\|media` | scoped (approve/reject/publish/unschedule: manager+) | Workflow; `media` = multipart `file` (sniffed JPG/PNG/GIF/WebP ≤10 MB, MP4/MOV/WebM ≤100 MB; bodies over 105 MB get 413). `approve`/`reject` accept `submittedAt` (the submission the reviewer saw — a newer resubmission is refused); authors can't approve their own post while another reviewer exists (Super Admins excepted) |
| `GET/DELETE /social/media/:id` | scoped | Stream image/video (nosniff, sandboxed) · remove |
| `GET/POST /ads/accounts` | scoped · manager+ | Ad accounts in scope · create manual account `{companyId, platform, name, currency}` |
| `PATCH/DELETE /ads/accounts/:id` | manager+ (API accounts: admin to delete) | `{monthlyBudget, isActive, name}` · remove |
| `GET /ads/accounts/:id/report?range&from&to&level=campaign|adgroup|ad|keyword|search_terms&campaignId` · `POST …/sync` · `POST …/import` | scoped · manager+ | Report with KPIs, trend and budget pacing · sync now · manual CSV |
| `GET/POST /competitors` | scoped · manager+ to create | List (`companyId, inactive=1`) · create `{companyId, name, domain, websiteId?, facebookPageId?, facebookPageName?, adSearchTerms?, adCountries?, googleAdvertiserId?, notes?}` |
| `GET/PATCH/DELETE /competitors/:id` | scoped · manager+ to change | Read · edit · delete (ads & rank history removed; domain research kept) |
| `POST /competitors/:id/sync-ads` · `POST /competitors/:id/ads` | manager+ · scoped | Pull public ads (Meta Ad Library, Transparency Center) · record an ad by hand |
| `GET /competitor-research/dashboard\|gap\|keywords\|pages\|snapshots\|scan?companyId=…` | scoped | Side-by-side comparison + ranking analysis · keyword gap (`ours, competitors=a,b, type, q, minVolume`) · a domain's ranked keywords / top pages / metric history / latest scan |
| `POST /competitor-research/refresh {companyId, domain, parts: overview\|keywords\|pages}` | manager+ | Provider research (own sites & competitors only) |
| `POST /competitor-research/snapshot` · `…/import-keywords?companyId&domain&tool` · `…/scan` · `…/track` | scoped | Manual metrics from another tool · keyword export import · website & content scan · gap keywords → Keywords |
| `GET/POST /backlink-checks` · `GET/DELETE /backlink-checks/:id` | scoped · manager+ to run/delete | Checks for a company · run a check `{companyId, target}` (domain or URL) · results (`q, follow, state=new\|lost\|live, domain, skip, take`) |
| `GET /backlink-checks/gap?companyId&ours&competitors` · `POST /backlink-checks/prospects` · `POST /backlink-checks/import?companyId&target&tool` | scoped | Link gap · gap domains → Backlink prospects · backlink export import |
| `GET /competitor-ads` (`companyId, competitorId, platform, status, theme, q, insights=1`) · `PATCH/DELETE /competitor-ads/:id` | scoped | Ad library across competitors / messaging insights · themes, notes, landing page (content fields only on manual ads) · delete manual ads |
| `GET /ai/generations` (`companyId, assistant, status, mine=1, q` · `catalogue=1` → assistants, tasks, configured providers) · `POST /ai/generations {companyId, task, inputs, provider?}` | scoped | AI drafts list · generate a draft (60/h per user) |
| `GET/PATCH/DELETE /ai/generations/:id` | scoped | Draft with the data given to the AI · edit text (author/manager, DRAFT/REJECTED) · delete (not once applied) |
| `POST /ai/generations/:id/submit\|withdraw\|approve\|reject\|apply` | scoped · manager+ to review | Workflow; `approve`/`reject` take `{note, submittedAt}`; `apply {kind: page_title\|page_meta\|task\|social_post\|aeo_prompts\|keywords\|review_reply, …}` — values must come from the approved text |
| `GET /aeo/dashboard?companyId&days&topic` · `GET /aeo/ideas?companyId` | scoped | AI-visibility dashboard · Search Console question ideas |
| `POST /aeo/prompts {companyId, prompts, topic?, platforms?, location?}` · `POST /aeo/brand {companyId, brandTerms}` | scoped · manager+ for brand terms | Track questions · brand names detected in answers |
| `GET/PATCH/DELETE /aeo/prompts/:id` · `POST /aeo/prompts/:id?action=check {platforms?}` · `?action=result {platform, answer?, citationUrls?, …}` | scoped · manager+ to check | Question with results · edit/pause · ask the engines now (billed per engine) · record a result manually |
| `GET /reports?companyId&type&take` · `GET /reports?catalogue=1` | scoped (see visibility) | Reports you can open · report types, sections, scopes, periods |
| `POST /reports {scopeType, companyId?, scopeId?, type, periodKind, from?, to?, sections?}` | scoped; `all` manager+; members `employee` = themselves | Generate a snapshot (120/h per user) |
| `GET /reports/:id` · `GET /reports/:id?export=pdf\|xlsx\|csv` · `DELETE /reports/:id` | creator / company access (members: own & about them) | Report data · file download · delete (members: their own) |
| `POST /reports/:id?action=summary {provider?}` · `?action=send {recipients, formats, waitForSummary?}` | summary: viewers · send: manager+ | Draft an AI executive summary (approval needed) · email now, or hold until the summary is approved |
| `GET/POST /report-schedules` · `PATCH/DELETE /report-schedules/:id` · `POST /report-schedules/:id?action=run` | manager+ (`all` scope: Super Admin) | Schedules {name, scopeType, companyId?, scopeId?, type, frequency WEEKLY\|MONTHLY\|QUARTERLY\|YEARLY\|CUSTOM, intervalDays?, sections?, recipients, formats, aiSummary?, isActive?} · run now |
| `POST /api/cron/run[?job=socialPublish,…]` | `Bearer CRON_SECRET` | Run all scheduled jobs, or only the named ones |
| `POST /integrations/:id?action=test {to?}` | admin | Send a test email (SMTP) or a test Slack message with the saved settings |
| `POST /reports/:id?action=sheets` | manager+ of the company | Create a Google Sheet with the report (company's Google Sheets connection) → `{url, spreadsheetId}` |
| `POST /competitor-research/refresh {…, provider: dataforseo\|ahrefs\|semrush}` | manager+ | Domain metrics from the chosen provider (Ahrefs/Semrush: overview only) |
| `GET /api/health` | public | `{status, db, dbLatencyMs, jobs: ok|stale, version}` — 200, or 503 when the database is unreachable |
| `GET /system` · `POST /system?job=<name>` | Super Admin | Version, database, job history & failures, production-readiness checks, 2FA adoption · run one job now |
