# Installation & Deployment

## Requirements

- Node.js 20+ (tested on 24)
- PostgreSQL 14+ (local dev can use the bundled embedded server)
- Optional: SMTP server (needed in production), S3-compatible storage (needed with more than one app instance). Redis is not used.

## 1. Environment

Copy `.env.example` to `.env` and fill in:

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | `postgresql://user:pass@host:5432/db?schema=public` |
| `APP_URL` | yes | Public base URL, used in email links. Session cookies are `Secure` when it starts with `https://` |
| `TRUST_PROXY` | no | `true` only behind a proxy that sets `X-Forwarded-For`; enables per-IP login limits (per-account limits always apply) |
| `ENCRYPTION_KEY` | yes | 32 random bytes, base64. `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. **Losing it makes stored API credentials unreadable; rotating it requires re-entering credentials.** |
| `CRON_SECRET` | yes | Long random string protecting `POST /api/cron/run` |
| `SESSION_TTL_DAYS` | no | Default 14 |
| `REQUIRE_EMAIL_VERIFICATION` | no | `true` in production |
| `SMTP_*` | prod | Without `SMTP_HOST`, emails (reset/verify/invite links, emailed reports) are printed to the server console — scheduled reports need SMTP in production |
| `STORAGE_DRIVER` + `S3_*` | no | `local` (default, `STORAGE_LOCAL_DIR`) or `s3` (AWS S3 / R2 / MinIO / Spaces: `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `S3_PREFIX`) |
| `LOG_LEVEL`, `LOG_FORMAT`, `APP_VERSION` | no | JSON logs on stdout (`pretty` for development); version shown on `/api/health` and System Status |
| `GOOGLE_CLIENT_ID/SECRET`, `META_APP_ID/SECRET`, `GOOGLE_ADS_DEVELOPER_TOKEN` | Phase 3/4 | OAuth apps and the Google Ads developer token — see INTEGRATIONS.md |
| `DATAFORSEO_LOGIN/PASSWORD`, `META_AD_LIBRARY_TOKEN` | no | Env alternatives to entering DataForSEO / Ad Library credentials in Settings → Integrations (Phase 5) |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `PERPLEXITY_API_KEY` (+ `*_MODEL`), `AEO_CHECK_DAYS` | no | AI assistant / AEO providers as env instead of Settings → Integrations (Phase 6) |

## 2. Database

Local (no install):

```bash
npm run db:local          # keeps running; data in ./.pgdata, port 5433
```

Then:

```bash
npx prisma migrate deploy # apply migrations (use `npm run db:migrate` when changing the schema)
npm run db:seed           # demo data — skip in production
```

Reset everything locally: `npm run db:reset` then `SEED_FORCE=1 npm run db:seed`.

## 3. Run

```bash
npm run dev               # development, http://localhost:3000
npm run build && npm start  # production mode
```

## 4. Scheduled jobs

Deadline/overdue reminders and session cleanup run via:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-app/api/cron/run
# or on the server: npm run jobs:run
```

Schedule hourly (system cron, Windows Task Scheduler, Vercel Cron, Kubernetes CronJob…).
Reminders are de-duplicated (max one per task per 20 h).

Scheduled social posts are published by the `socialPublish` job — run it every 5 minutes so posts go out on time:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "https://your-app/api/cron/run?job=socialPublish"
```

Other jobs: `socialAdsSync` (Facebook Pages every 6 h, ad accounts every 3 h), `budgetAlerts`, `metaTokenExpiry`,
`googleSync`, the SEO monitors, `competitorSync` (competitors' public ads about once a day, new-ad alerts,
interrupted site scans), `aeoTracking` (weekly AI-visibility re-checks, ≤ 25 questions per run) and
`slackAlerts` (alerts to Slack, also every 5 minutes with `scripts/cron-loop.mjs`), `reportSchedules` (scheduled reports due since the last run, ≤ 50 per run; each goes out the morning after its
period ends, 06:00 UTC) — all included in the hourly run.

Every run is recorded (System Status → Scheduled jobs); a job that is still running is skipped by the next call, so
overlapping schedulers can't double-run work. Without a platform cron, `node scripts/cron-loop.mjs` (also the
`scheduler` service in docker-compose.yml) calls the endpoint on the right cadence.

## 5. Production deployment

See **[DEPLOYMENT.md](DEPLOYMENT.md)**: Docker Compose (app + PostgreSQL + scheduler + nightly backups), managed
platforms with several instances, TLS proxy, backups and restore drill, monitoring, security checklist, upgrades.