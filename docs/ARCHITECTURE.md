# MarketingHub — System Architecture & Roadmap

This document is the answer to the "analyze first, then build" instruction in
`Project_requirments.md`. It defines the final architecture, module structure,
database design and the phased roadmap. Phase 1 is implemented in this repository.

---

## 1. Architecture overview

```
┌──────────────────────────── Browser (React 19 / Next.js App Router) ─────────────────────────────┐
│  Server Components (read)  ──►  Service layer (scoped queries)                                   │
│  Client Components (write) ──►  REST API  /api/v1/**  (JSON, zod-validated)                       │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
                     │                                   │
          ┌──────────▼──────────┐             ┌──────────▼───────────┐
          │  lib/auth  (session │             │  lib/services/*      │  ← business rules, RBAC,
          │  cookies, RBAC,     │             │  company isolation,  │    audit logging,
          │  permission matrix) │             │  notifications       │    notifications
          └──────────┬──────────┘             └──────────┬───────────┘
                     │                                   │
          ┌──────────▼───────────────────────────────────▼───────────┐
          │                Prisma ORM  →  PostgreSQL                  │
          └──────────────────────────────┬───────────────────────────┘
                                         │
   ┌─────────────────────────────────────┼─────────────────────────────────────┐
   │ lib/integrations/* (server only)    │  lib/jobs/* (scheduled work)         │
   │  provider registry: google, meta,   │  deadline reminders, data sync,      │
   │  seo providers, AI providers, smtp  │  scheduled reports — cron endpoint,  │
   │  credentials AES-256-GCM encrypted  │  run history + overlap lock in PG)   │
   └─────────────────────────────────────┴─────────────────────────────────────┘
```

**Key decisions**

| Concern | Decision | Why |
|---|---|---|
| Framework | Next.js 15 (App Router) + TypeScript, single deployable | One codebase for UI and REST API; can split API into NestJS later without changing the service layer. |
| API style | REST under `/api/v1`, every handler wrapped by `withApi()` (auth → permission → zod validation → error mapping) | Requirement; uniform error/validation behaviour. |
| Data access | All reads/writes go through `lib/services/*` which apply **company scope** from the session | Enforces strict company data separation in one place. |
| Auth | Own session auth: bcrypt password hashes, random 256-bit session tokens stored hashed (SHA-256) in `Session`, httpOnly SameSite=Lax cookie; email verification + password reset tokens; optional TOTP 2FA with recovery codes; users see and revoke their sessions | No beta dependencies, full control over RBAC and session revocation. |
| RBAC | 3 roles (SUPER_ADMIN, MANAGER, MEMBER) + permission matrix in `lib/auth/permissions.ts`; per-company/per-project assignments | Roles from the spec; matrix is configurable and extendable to custom roles (Role/Permission tables). |
| Data provenance | Every metric table has `source` = `API` \| `MANUAL` \| `ESTIMATE` (+ `provider`) | Requirement: never present estimates or manual data as verified. UI shows a provenance badge everywhere. |
| Secrets | Integration credentials encrypted with AES-256-GCM using `ENCRYPTION_KEY`; never serialised to the client | Requirement 16. |
| Files | `lib/storage` driver interface: `local` (dev, `./uploads`) or `s3` (any S3-compatible) | Requirement; swap with an env var. |
| Jobs | `lib/jobs` job registry; run via `POST /api/cron/run` (secured by `CRON_SECRET`), `npm run jobs:run` or `scripts/cron-loop.mjs`; each run recorded in `JobRun` with an overlap lock | No Redis/queue to operate; any scheduler (platform cron, Kubernetes CronJob, the compose `scheduler` service) works, and duplicate calls are harmless. |
| Rate limits | Fixed windows in the `RateLimitBucket` table (one atomic upsert per check) | Shared by all app instances without Redis; login lockouts survive restarts. |
| Charts/UI | Tailwind CSS v4, shadcn-style local components (`components/ui`), Recharts, lucide icons | Requirement; no runtime CSS-in-JS. |

---

## 2. Module structure

```
app/
  (auth)/login, forgot-password, reset-password, verify-email
  (app)/                     ← authenticated shell (sidebar + topbar + company/project selector)
    dashboard                ← role-aware dashboard (Super Admin / Manager / Member)
    companies, companies/[id] (websites, projects, team, integrations tabs)
    projects, projects/[id]
    tasks, tasks/[id]        ← task board/table, detail with comments, files, history, approval
    approvals                ← manager review queue
    users, users/[id]        ← user management & profile/performance
    notifications, activity  ← notification center & audit log
    settings/integrations    ← provider catalogue, connection status, encrypted credentials
    seo/*, gbp/*, social/*, analytics/*, search-console/*, competitors/*, ads/*, reports/*, ai/*
                             ← Phase 2-7 modules (placeholders show the phase they ship in)
  api/v1/**                  ← REST endpoints
lib/
  auth/        session, password, permissions, guards
  services/    companies, websites, projects, tasks, users, notifications, audit, dashboard
  integrations/ registry + provider definitions + crypto
  storage/     local / s3 driver
  jobs/        deadline reminders (Phase 1), sync & report jobs (later)
  validation/  zod schemas shared by API and forms
  csv/         CSV/Excel import-export helpers
components/
  ui/          button, input, select, dialog, table, badge, card, tabs, ...
  layout/      sidebar, topbar, context selector, notification bell
  charts/      KPI cards, line/bar/pie wrappers
prisma/        schema.prisma, migrations, seed.ts
docs/          ARCHITECTURE, SETUP, INTEGRATIONS, TESTING
```

---

## 3. Database design (summary)

Full definitions: `prisma/schema.prisma`. All tenant data carries `companyId`
(directly or via its parent) with an index; services always filter by the
companies the session can see.

| Domain | Tables |
|---|---|
| Identity & access | `User`, `UserProfile` (fields on User), `Role`, `Permission`, `RolePermission`, `Session`, `VerificationToken` |
| Tenancy | `Company`, `CompanyMember` (user↔company + company role), `Website`, `Project`, `ProjectAssignment` |
| Work | `Task`, `TaskComment`, `TaskAttachment`, `TaskActivity` |
| SEO (Phase 2) | `SeoPage`, `SeoChecklistItem`, `SeoAudit`, `SeoAuditIssue`, `Keyword`, `KeywordRanking`, `Backlink`, `GuestPostSite`, `GuestPost`, `Citation` |
| AEO (Phase 6) | `AeoPrompt`, `AeoResult` (platform, brand mentioned, cited, source=API/MANUAL/ESTIMATE) |
| Competitors (5) | `Competitor`, `CompetitorAd`, `CompetitorRank`, `DomainSnapshot`, `DomainKeyword`, `DomainPage`, `SiteScan`, `BacklinkCheck` (+ `BacklinkCheckLink`, `BacklinkCheckDomain`) |
| Google Business (3) | `BusinessProfile`, `Review`, `ReviewResponse` |
| Social (4) | `SocialAccount` (platform enum: FACEBOOK, INSTAGRAM…), `SocialPost`, `SocialMetric` |
| Analytics (3) | `AnalyticsAccount`, `AnalyticsMetric` |
| Search Console (3) | `SearchConsoleAccount`, `SearchPerformance` |
| Advertising (4) | `AdAccount`, `AdCampaign`, `AdMetric` |
| Reporting (7) | `Report`, `ReportSchedule` |
| AI (6) | `AiGeneration` (prompt, output, status DRAFT/APPROVED/REJECTED, approver) |
| Platform | `Notification`, `Integration` (per company or global, status, OAuth token expiry), `ApiCredential` (encrypted), `ActivityLog` (user, action, entity, company, project, before, after, timestamp) |

Conventions: `cuid()` ids, `createdAt/updatedAt`, soft-delete via `archivedAt`
where history matters (companies, projects, users are deactivated, not deleted),
composite indexes on `(companyId, status)` / `(assigneeId, status)` / `(companyId, date)`
for metric tables, unique constraints for natural keys (e.g. keyword+website+location).

---

## 4. Access control model

| Capability | Super Admin | Manager | Team Member |
|---|---|---|---|
| Companies: create/delete | ✔ | – | – |
| Companies: edit | ✔ | assigned | – |
| Companies: view | all | assigned | assigned |
| Websites / Projects: create/edit | ✔ | assigned companies | – |
| Users: create/edit/deactivate | ✔ | – (view team) | own profile |
| Tasks: create/assign/reassign | ✔ | assigned companies | – (create personal tasks for own projects) |
| Tasks: update status/progress, comment, upload | ✔ | ✔ | own tasks |
| Tasks: approve/reject | ✔ | assigned companies | – |
| Integrations & credentials | ✔ | view status | – |
| Audit log | all | assigned companies | own actions |

Team members only see companies where they have a `CompanyMember` row **and**
projects where they have a `ProjectAssignment` row.

Task workflow:
`NOT_STARTED → IN_PROGRESS → UNDER_REVIEW → (COMPLETED | REVISION_REQUIRED → IN_PROGRESS …)`.
Only reviewers can move UNDER_REVIEW → COMPLETED / REVISION_REQUIRED.

---

## 5. Integration architecture

`lib/integrations/registry.ts` declares every provider (GA4, GSC, GBP, Google Ads,
Meta Graph/Marketing/Ad Library, Ahrefs, Semrush, DataForSEO, PageSpeed, OpenAI,
Anthropic, Gemini, SMTP, Slack, Google Sheets, Zoho) with: auth type
(OAuth2 / API key / basic), required credential fields, scopes, docs URL, and
the phase it is implemented in. The settings UI is generated from this registry, so
Super Admins can store credentials (encrypted) and see connection status now; each
phase adds the provider client (`connect`, `refreshToken`, `sync`) behind the same
interface. Rate limits and retries are handled in a shared `fetchWithRetry`
(exponential backoff on 429/5xx). Where an API is unavailable every module offers
manual entry, flagged `source = MANUAL`.

---

## 5b. SEO workspace design (Phase 2)

- **Definition-driven records** (`lib/seo/defs.ts`): keywords, backlinks, guest posts, publisher sites,
  citations and pages are described once (fields, types, list columns, filters, import aliases, natural
  key). The same definition drives zod validation, scoped CRUD (`lib/seo/records.ts`), the generic REST
  API (`/api/v1/seo/:resource`), list/filter/table UI, the create/edit form, CSV/Excel export and import.
- **Import**: header mapping by label/key/aliases, references by email/name/URL, per-row validation,
  dry-run preview, upsert on the natural key (e.g. backlink = source+destination per company).
- **Live checks** run server-side through `lib/net/safe-fetch.ts` (SSRF guard: public IPs only, every
  redirect re-validated, size/time limits). `lib/seo/analyzer.ts` parses HTML (cheerio);
  `lib/seo/crawler.ts` runs audits in-process (BFS, robots-aware, concurrency 4, ≤500 pages);
  `lib/seo/verify.ts` confirms links and detects lost ones.
- **Providers**: PageSpeed Insights (works keyless at low quota; key recommended), DataForSEO
  (metrics, difficulty, suggestions, SERP rank). Results are stored with `source = API`; manual
  entries `MANUAL`; traffic estimates are always labelled as estimates.
- **Jobs** (`lib/jobs/seo.ts`): scheduled audits + recovery, weekly backlink/guest-post re-verification,
  weekly rank tracking (only when DataForSEO is connected).

## 5c. Google integrations design (Phase 3)

- `lib/google/oauth.ts` — consent URL with PKCE (S256) + random state in a short-lived HMAC-signed httpOnly cookie
  (bound to the admin who started it); code exchange; tokens stored per product connection (`Integration`
  rows `google_analytics` / `google_search_console` / `google_business_profile`) as AES-GCM `ApiCredential`s;
  `getAccessToken` refreshes ahead of expiry (single-flight), marks connections `EXPIRED` on `invalid_grant`
  and alerts Super Admins; `googleFetch` retries once on 401.
- `lib/google/clients.ts` (official REST endpoints) + `lib/google/mappers.ts` (pure, unit-tested mapping).
- `lib/google/connections.ts` — discovery and linking; a source can only be linked if the connected Google login
  can actually see it.
- `lib/google/sync.ts` — first sync backfills `GOOGLE_BACKFILL_DAYS` (90); then GA4 re-syncs the last 3 days,
  GSC the last 7 (both providers revise recent data); windows are replaced, never appended. Reviews upsert by
  Google review id; notifications only after the first sync.
- `lib/google/reports.ts` — GA4 users for a period come from a live, cached GA4 call (daily sums would
  double-count); GSC position is impression-weighted; opportunities use transparent thresholds (CTR benchmark
  curve is only used to *flag* pages, never displayed as data).
- `lib/google/reviews.ts` — reply workflow DRAFT → PENDING_APPROVAL → APPROVED → PUBLISHED (API) or
  "posted manually"; REJECTED with a note returns to the author.
- Testing: `scripts/mock-google.mjs` emulates the endpoints (OAuth incl. PKCE verification); the app instance on
  :3101 is started with `GOOGLE_API_BASE_OVERRIDE` and the e2e suite runs in a temporary company.

## 5d. Social & advertising design (Phase 4)

- **Meta** (`lib/meta/*`): Facebook Login (`/oauth/meta/start` → signed, user-bound state cookie → code exchange →
  long-lived token) or a system-user token (`POST /meta/token`); `debug_token` verifies the token belongs to our
  app and which permissions were granted — each product (`meta_pages`, `meta_ads`) connects only if its required
  scopes are present. Every Graph call carries `appsecret_proof`; paging links are followed only on the Graph host.
  Token rejections (code 190) mark the connection `EXPIRED` and alert Super Admins; `metaTokenExpiry` warns a week
  before a 60-day token expires.
- **Pages**: discovery lists `/me/accounts` tagged with the owning Business Portfolio; linking re-fetches the Page
  token server-side and stores it encrypted on `SocialAccount.pageToken` (never selected for API responses).
  Insights are requested one metric at a time from a newest-first candidate list (Meta has retired several Page
  metrics) and mapped to the Pacific-time reporting day; unaccepted columns are recorded in
  `unavailableMetrics` and stay null. Posts made on the page are imported (`origin = IMPORTED`).
- **Content calendar** (`lib/social/posts.ts`): `PostStatus` DRAFT → PENDING_APPROVAL (content frozen) →
  APPROVED / SCHEDULED (connected page + future time) → PUBLISHING (atomic `updateMany` claim) → PUBLISHED | FAILED;
  REJECTED needs a note. Content or media edits on an approved post reset it to DRAFT; time-only changes keep
  approval. Publishers are a per-platform map (`lib/social/publish.ts`) — Facebook implemented (feed / photo /
  multi-photo via unpublished uploads + `attached_media` / video), Instagram slot ready. Publishing is never
  retried automatically; a post stuck in PUBLISHING for 15 min becomes FAILED with a "check the page first" note.
  Manual accounts follow the same approval workflow and are recorded as published by hand.
- **Ads** (`lib/ads/*`, `lib/meta/ads.ts`, `lib/google/ads.ts`): one normalized model — `AdAccount` →
  `AdCampaign` → `AdGroup` (ad set / ad group), `Ad`, `AdKeyword`; daily `AdMetric` rows per level
  (campaign / adgroup / ad / keyword) and `AdSearchTerm`. Syncs replace an overlap window (7 days, conversions are
  attributed late) inside a transaction; entities no longer returned are flagged `removed` (history kept).
  Meta budgets arrive in minor units; Meta leads use the de-duplicated `lead` action, purchases the first of
  `omni_purchase`/`purchase`/pixel purchase. Google Ads uses GAQL `googleAds:search` with the developer token
  (env) and `login-customer-id` for MCC clients; money comes in micros. Reach is per-day and labelled as a sum.
  Budget pacing uses the account's time zone; alerts are de-duplicated per threshold per month.
- Concurrent syncs of the same account share one run (`lib/single-flight.ts`).
- Testing: `scripts/mock-meta.mjs` (Graph + Marketing API, verifies `appsecret_proof`) and Google Ads routes in
  `scripts/mock-google.mjs`; both expose `/__reset` and the e2e suite `tests/social-ads.test.ts` runs in a
  temporary company.

## 5e. Competitor intelligence design (Phase 5)

- **Domain-keyed research tables** hold data for competitors *and* the company's own sites, so "you vs them" reads
  one shape: `DomainSnapshot` (dated metrics per provider), `DomainKeyword` (ranked keywords per domain + location,
  replaced on refresh), `DomainPage` (top pages), `SiteScan` (crawler output), `BacklinkCheck` (+ `…Link`,
  `…Domain`). Research is only allowed for the company's own domains and its `Competitor` rows
  (`assertCompanyDomain`), always company-scoped. Every row carries `provider` + `source`; third-party traffic (`etv`)
  is a provider **estimate** and is labelled so in every view.
- **Providers** (`lib/competitors/provider.ts`): DataForSEO Labs `domain_rank_overview`, `ranked_keywords` (ordered
  by etv, max 1,000), `relevant_pages`; Backlinks `summary`, `backlinks`, `referring_domains`, `anchors` (a separate
  DataForSEO subscription — overview still stores organic data if it's missing); SERP `ads_search` (live) for Google
  Ads Transparency Center creatives (Google publishes no API and no spend). Credentials come from Settings →
  Integrations, else `DATAFORSEO_LOGIN/PASSWORD`. Paid calls are manager-only and rate-limited; manual entry and
  Semrush/Ahrefs/Majestic exports are open to the company's team and labelled `"<tool> (manual)"`.
- **Keyword gap** (`gap-core.ts`, pure): per keyword → missing / weak / strong / shared / unique, positions > 100
  count as not ranking, metrics taken from whichever set has them, sorted by volume × how far behind. Gap keywords
  can be added to the Keywords module with their provenance.
- **Ranking analysis**: `runRankChecks` passes the company's competitor domains to `serpRank`, which reads their
  positions from the same SERP (`CompetitorRank`) — no extra provider cost.
- **Site scan** (`scan.ts`): reuses the audit crawler's robots/`safeFetch` (SSRF guard, robots.txt Disallow
  respected), reads sitemaps with `<lastmod>`, samples ≤ 20 pages (newest content first, one per section) and
  stores sections, 12-month publishing cadence, word counts, schema types and title/heading themes. Runs async (max
  3 concurrent, one per site); interrupted scans are failed by the `competitorSync` job.
- **Backlink checker** (`backlinks.ts`): one check = summary + up to 1,000 links + 1,000 referring domains + 100
  anchors; `truncated` records when the provider has more. Link gap = referring domains (not lost) of competitors'
  latest checks minus our latest check — it requires our own check so "doesn't link to us" is known, not assumed.
  Gap domains become `Backlink` prospects (`PROSPECT_IDENTIFIED`).
- **Competitor ads** (`ads.ts`): Meta Ad Library `ads_archive` (page ids or search terms, `ad_reached_countries`,
  `ad_active_status=ALL`, paged) — the API's `ad_snapshot_url` embeds our token and is never stored; we store the
  public `facebook.com/ads/library/?id=` link. Spend/impressions are stored only as Meta's published ranges
  (political/issue ads); EU reach as published. Unrendered template placeholders and duplicate variations are
  dropped. Team annotations (themes, notes, landing page) survive re-syncs; synced content is read-only, manual ads
  are editable. `competitorSync` (hourly run; each competitor at most every ~20 h) notifies the company manager of
  newly seen ads after the first baseline sync.
- Testing: `scripts/mock-seo.mjs` (DataForSEO + a fake competitor site; verifies Basic auth and the etv ordering) and
  the Ad Library route in `scripts/mock-meta.mjs`; `tests/competitors.test.ts` runs on the :3101 instance (which sets
  `ALLOW_PRIVATE_FETCH=true` so the fake site on localhost can be scanned — test instance only).

## 5f. AI assistant & AEO design (Phase 6)

- **Providers** (`lib/ai/*`): one adapter per vendor — Claude through the official `@anthropic-ai/sdk` (default model
  `claude-opus-5-5`, effort `medium`, server-side refusal fallbacks `fallbacks: "default"`), OpenAI Responses API,
  Gemini `generateContent`, Perplexity Sonar (AEO only). Keys and model come from Settings → Integrations (encrypted)
  or `*_API_KEY` env; the first configured writer (Claude → OpenAI → Gemini) is the default. Provider failures surface
  as 502/429 with the vendor's message (`ProviderError` in `lib/api.ts`), never as a generic 500.
- **Grounding & approval** (`lib/ai/assistant.ts`, `tasks.ts`, `context.ts`): every task builds its context from
  platform data only (page inventory + live fetch limited to the company's/competitors' domains, tracked keywords,
  Search Console queries, competitor research, AEO results, GA4/GSC/ads/social totals vs the previous period). The
  system prompt forbids invented facts, marks unknowns `[to confirm]` and treats `<data>` as untrusted (prompt
  injection). The exact context is stored on `AiGeneration.context` and shown to reviewers. Workflow: DRAFT (author
  may edit) → PENDING_APPROVAL (frozen) → APPROVED / REJECTED (manager; author can't approve their own while another
  reviewer exists; `submittedAt` guard against stale pages) → applied. `applyGeneration` only accepts values that
  appear in the approved text (`normLine`), then updates the page / creates a calendar draft (with its own approval),
  AEO questions, keywords or a task. AI review replies are saved as reply drafts in the Reviews inbox, whose manager
  approval still gates Google.
- **AEO** (`lib/aeo/*`): `AeoPrompt` per company (+ topic, engines, location) → `AeoResult` per engine check with the
  full answer, citations, provider and model. `detect.ts` (pure) finds brand / competitor names (legal suffixes
  stripped, word boundaries) and domains in the answer and citation hosts. Engines: ChatGPT ≈ OpenAI + `web_search`,
  Claude + `web_search_20260209`, Gemini + `google_search` (grounding redirect URIs attributed to the source domain),
  Perplexity Sonar, Google AI Overviews (`serp/google/organic/live/advanced`, `load_async_ai_overview`) and AI Mode
  (`serp/google/ai_mode/live/advanced`) via DataForSEO; Copilot is manual. "No answer shown" and failed checks are
  stored but excluded from rates. Dashboard: latest answer per question × engine → mention/citation rates, share of
  voice, weekly trend, topic authority and cited-source analysis. `aeoTracking` re-checks active questions weekly
  (≤ 25 per run) and notifies the company manager when a mention appears or disappears.
- Testing: AI vendor routes live in `scripts/mock-seo.mjs` (`/ai/<provider>/…`, `/__ai-calls` shows exactly what was
  sent); `tests/ai-aeo.test.ts`.

## 5g. Reporting design (Phase 7)

- **Catalogue** (`lib/reports/catalogue.ts`): 16 section builders combined into 17 report types; scopes company /
  website / project / campaign / employee / all. `sectionsForScope` drops sections that don't apply (an employee
  report has no GA4 section). **Periods** (`period.ts`, pure, unit-tested): the last *complete* day/week (Mon–Sun)/
  month/quarter/year, or custom dates (≤ 2 years, not in the future); the comparison period is the previous calendar
  unit or, for custom ranges, the same number of days just before. Chart buckets: days ≤ 62 days, then weeks, then months.
- **Snapshot**: `createReport` resolves and authorises the scope (`resolveScope`), runs each section builder
  (`sections.ts`) and stores the result as `Report.data` JSON — reports don't change when data changes later; generate
  a new one for fresh numbers. A failing section is stored as "unavailable" with the reason instead of failing the
  report. Ad money is grouped per currency; provider estimates keep their labels; nothing is filled in.
- **Visibility**: managers/admins see company reports for companies they can access; reports without a company
  (all-company, cross-company employee reports) only their creator and Super Admins. **Members** see only reports they
  generated and reports about themselves; their own reports use the same task / SEO-record visibility as their lists
  (assigned projects, records assigned to or created by them), so a report never shows more than the app does.
- **AI summary**: `draftSummary` creates an `AiGeneration` (`kind report_executive`, `refType report`) from a
  numbers-only view of the report (no task titles or other free text). Approval (four-eyes rules of Phase 6) calls
  `onSummaryApproved`, which copies the text onto `Report.aiSummary` — only if it is still the report's current draft —
  and releases an email waiting in `AWAITING_APPROVAL`.
- **Exports** (`export.ts`): Excel (exceljs: summary sheet + one sheet per table), CSV (KPIs, then each table; free-text
  cells prefixed against formula injection; UTF-8 BOM), PDF (pdfkit, built-in fonts: KPI table with coloured change,
  first chart as bars, tables up to 25 rows with "+N more in Excel/CSV").
- **Delivery** (`deliver.ts`, `schedules.ts`): one email per recipient (≤ 25) with the chosen attachments via
  `lib/mail.ts` (SMTP env). `ReportSchedule` stores scope, type, sections, frequency (+ `intervalDays`), recipients,
  formats and `aiSummary`; the hourly `reportSchedules` job runs due schedules as their creator for the period that
  just ended, then advances `nextRunAt` (06:00 UTC after the period). Failures are kept in `lastError` and the schedule
  moves on to the next period instead of retrying every hour.
- Testing: `MAIL_CAPTURE_URL` (test instance only, localhost URLs only) posts each email to `scripts/mock-seo.mjs`
  `/__mail`; `tests/reports.test.ts`.

## 5h. Hardening & operations (Phase 8)

- **Two-factor authentication** (`lib/auth/totp.ts` pure RFC 6238, `lib/auth/two-factor.ts`): opt-in per user. Setup
  stores the secret AES-GCM encrypted and only activates after a valid code; enabling signs out other sessions and
  returns 10 recovery codes once (stored as SHA-256). Sign-in: password → 5-minute single-use `TWO_FACTOR_LOGIN` ticket
  (not a session) → code; the last accepted time step is stored (conditional update) so a code can't be replayed;
  recovery codes are consumed atomically. Super Admins can reset a user's 2FA (audited, signs them out).
- **Sessions**: My profile lists active sessions (device, IP, last seen) with sign-out per session or all others.
- **Rate limiting** moved from process memory to PostgreSQL (`RateLimitBucket`), so limits hold across instances.
- **Errors & logs** (`lib/log.ts`): JSON lines with secret-key redaction; unhandled API errors return a short `ref`
  that is logged with path, method and stack.
- **Jobs** (`runJob`): a transaction-scoped advisory lock + "running" row prevent overlapping runs across instances;
  each run's duration, result or error is stored (30-day retention by `cleanup`). `/api/health` reports DB latency and
  whether jobs are stale; **System Status** (Super Admin) shows jobs, failures, readiness checks and 2FA adoption.
- **Storage**: `s3` driver (official AWS SDK, lazy-loaded) for AWS S3 and S3-compatible services; private objects only.
- **Headers**: Content-Security-Policy (no foreign scripts/frames/objects, `connect-src 'self'`), HSTS, COOP, plus
  the existing X-Frame-Options / nosniff / Referrer-Policy / Permissions-Policy.
- **Deployment**: `Dockerfile` (non-root, healthcheck, optional migrate on start), `docker-compose.yml` (PostgreSQL,
  app, scheduler, nightly `pg_dump` with retention), `scripts/backup.sh` / `restore.sh`, CI workflow — see DEPLOYMENT.md.
### Decisions from the Phases 5–8 review

- AI drafts may have **no company** (summaries of all-company / cross-company employee reports): visible to their
  creator and Super Admins, approved by a Super Admin. Four-eyes covers the author **and** whoever last rewrote the text.
- AEO questions added by members start **paused**; a manager starts weekly (billed) tracking.
- Backlinks / guest posts record `lostAt`; reports count losses by it. Schedules re-check their creator's role on every
  run and claim each run atomically.
- Competitor "latest metrics" merge fields from the newest snapshot that has each one (180 days), naming every provider.
- Per-IP rate limits exist only behind a trusted proxy; login attempts are reserved before the password check.

## 6. Development roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 Foundation | Architecture, full DB schema, auth (login, sessions, verify email, reset password), users & profiles, RBAC, companies, websites, projects, assignments, tasks (comments, attachments, history, approval workflow), notifications, audit log, role dashboards, integration settings shell, CSV export | **Implemented** |
| 2 SEO workspace | On-page pages & checklists, off-page/backlinks (+CSV/Excel import), guest posts, citations, keywords & rankings, audits (PageSpeed API) | **Implemented** |
| 3 Google | OAuth connect, GBP + reviews (approval workflow; AI drafts arrive in Phase 6), GA4, Search Console (+ opportunity → task) | **Implemented** |
| 4 Social & Ads | Facebook pages, content calendar w/ approval, Meta Ads, Google Ads | **Implemented** |
| 5 Competitors | Competitors, keyword gap, backlink checker (DataForSEO + Ahrefs/Semrush exports), Ad Library & Transparency Center | **Implemented** |
| 6 AI & AEO | Multi-provider AI assistant, content generation w/ approval, AEO prompt tracking | **Implemented** |
| 7 Reporting | Report builder, PDF/Excel/CSV export, schedules, email delivery, AI summaries | **Implemented** |
| 8 Hardening | 2FA, sessions, security/API/role-permission tests, performance (load test + indexes), S3 storage, monitoring, Docker deployment, backups | **Implemented** |

Each phase ends with: typecheck, build, automated tests, and a role-by-role smoke
test of existing features.
