# Production deployment

MarketingHub is one Next.js application, a PostgreSQL database, a scheduler that calls the job endpoint, and file
storage. Redis is not required: rate limits and job locks are stored in PostgreSQL, so any number of app instances
share them.

```
             HTTPS                 http :3000                    PostgreSQL 15+
 Browser ──▶ reverse proxy / LB ──▶ app (1…n instances) ──────▶ (managed, daily backups + PITR)
                                     ▲          │
                  scheduler ─────────┘          └──▶ S3-compatible storage (uploads, required with >1 instance)
       (POST /api/cron/run every 5 min / hourly)  └──▶ SMTP · Google / Meta / DataForSEO / AI provider APIs
```

## 1. Option A — one server with Docker Compose

Requirements: a Linux VM with Docker (2 vCPU / 4 GB RAM is plenty for hundreds of companies), a domain name.

```bash
git clone <your repository> marketinghub && cd marketinghub
cp .env.example .env
# Required in .env:
#   ENCRYPTION_KEY   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
#   CRON_SECRET      a long random string
#   APP_URL          https://marketing.example.com   (https → Secure cookies)
#   POSTGRES_PASSWORD  letters and digits only (it goes into a URL): openssl rand -hex 24
#   SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM
#   REQUIRE_EMAIL_VERIFICATION=true
docker compose up -d --build
docker compose exec app npm run db:seed   # FIRST INSTALL ONLY — creates demo users; change/deactivate them afterwards
```

`docker-compose.yml` starts:

| Service | What it does |
|---|---|
| `db` | PostgreSQL 17 with a named volume |
| `app` | The application on `127.0.0.1:3000`; applies pending migrations at start (`RUN_MIGRATIONS=true`) |
| `scheduler` | `scripts/cron-loop.mjs`: `socialPublish` every 5 minutes, all jobs hourly |
| `backup` | `scripts/backup.sh` every night at 02:30 UTC into `./backups` (kept `BACKUP_KEEP_DAYS`, default 14) |

**TLS reverse proxy** — e.g. Caddy (automatic Let's Encrypt certificates), `/etc/caddy/Caddyfile`:

```
marketing.example.com {
  encode gzip
  request_body { max_size 110MB }   # video uploads are up to 100 MB
  reverse_proxy 127.0.0.1:3000
}
```

nginx equivalent: `client_max_body_size 110m; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header Host $host; proxy_pass http://127.0.0.1:3000;`. Keep `TRUST_PROXY=true` only when the app is
reachable *exclusively* through the proxy (Compose binds it to 127.0.0.1 for that reason).

Then register the OAuth redirect URIs with the real domain (see INTEGRATIONS.md) and open **System Status** as a
Super Admin: every critical check should be green.

## 2. Option B — managed platforms (several instances)

Any Node 20+ host works (AWS ECS/Fargate, Google Cloud Run, Azure Container Apps, Render, Fly.io, Railway,
Kubernetes…). Use the `Dockerfile` or `npm ci && npx prisma generate && npm run build && npm start`.

- **Database**: managed PostgreSQL 15+ (RDS, Cloud SQL, Azure Flexible Server, Neon…) with automated daily backups and
  point-in-time recovery. With many instances, size the connection pool: Prisma opens `connection_limit`
  (default `2 × CPUs + 1`) per instance — add `?connection_limit=10` to `DATABASE_URL` or use PgBouncer.
- **Migrations**: run `npx prisma migrate deploy` once per release (a release step / init container), not in every
  replica — or set `RUN_MIGRATIONS=true` on exactly one task.
- **Storage**: `STORAGE_DRIVER=s3` with a private bucket (enable versioning). With an instance/task role the app
  needs no keys; grant only `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `arn:aws:s3:::<bucket>/*`.
- **Scheduler**: one caller of the job endpoint, e.g. Cloud Scheduler / EventBridge / Vercel Cron / a Kubernetes
  CronJob: `POST https://<app>/api/cron/run` with `Authorization: Bearer $CRON_SECRET` hourly, plus
  `?job=socialPublish` every 5 minutes. A job that is still running is skipped, so retries and overlaps are safe.
- **Health checks**: `GET /api/health` (200 when the database answers, 503 otherwise).
- **Client IPs**: set `TRUST_PROXY=true` only when the app is reachable exclusively through your load balancer
  (it then reads the last `X-Forwarded-For` hop for per-IP login limits and session IPs). Without it, per-IP limits
  are skipped and only the per-account limits apply.
- **Long requests**: site audits and big reports can take up to a few minutes — set the platform's request timeout
  to at least 300 s (serverless platforms with short limits are not a good fit).

## 3. Backups and restore

- Managed database: rely on the provider's automated backups + PITR, and additionally keep the nightly logical dump
  (`scripts/backup.sh`) in a different account/region (e.g. `aws s3 sync ./backups s3://<backup-bucket>/db/`).
- Uploaded files: S3 bucket versioning/replication, or snapshots of the `uploads` volume.
- `ENCRYPTION_KEY` must be backed up **separately** (secret manager): without it, stored integration credentials
  (Google/Meta tokens, API keys) and 2FA secrets in a restored database can't be read.
- **Restore drill (do it before go-live and quarterly)**:
  ```bash
  createdb -h <host> -U <user> marketinghub_restore_test
  TARGET_DATABASE_URL=postgresql://<user>:<pass>@<host>:5432/marketinghub_restore_test \
    scripts/restore.sh backups/marketinghub-<stamp>.dump --yes
  ```
  Point a staging app at the restored database and check `/api/health` and a few pages. `restore.sh` refuses to run
  without `--yes` and reads `TARGET_DATABASE_URL` (never `DATABASE_URL`) so it can't overwrite production by accident.

## 4. Monitoring and logs

- **Logs**: one JSON object per line on stdout (`LOG_FORMAT=pretty` for development). Unexpected errors are logged with
  a short reference shown to the user ("reference 3fa9c2d1"), so support can find the exact entry. Secrets in log
  context are redacted.
- **Uptime**: alert when `/api/health` is not 200, or when its `jobs` field is `stale` (no successful scheduled job
  for 3 hours — the scheduler is down or failing).
- **System Status** (Super Admin → Administration): version, database latency and size, every job's last run,
  duration, last error and 24-hour failures (with "Run now"), production-readiness checks, 2FA adoption by role.
- Job history is kept 30 days (`JobRun`); audit log entries are kept indefinitely (Activity Log, exportable).

## 5. Security checklist

- [ ] HTTPS only; `APP_URL` starts with `https://` (Secure cookies; HSTS is sent on every response).
- [ ] `ENCRYPTION_KEY`, `CRON_SECRET`, database and SMTP credentials in a secret manager — never in the image or git.
- [ ] `REQUIRE_EMAIL_VERIFICATION=true`; `ALLOW_PRIVATE_FETCH` unset; no `*_API_BASE_OVERRIDE` / `MAIL_CAPTURE_URL`.
- [ ] Demo users from the seed deactivated or their passwords changed.
- [ ] Super Admins and Managers turn on two-factor authentication (My profile → Two-factor authentication).
- [ ] The app is reachable only through the proxy/load balancer; the database only from the app's network.
- [ ] Backups copied off-site; restore drill done; `ENCRYPTION_KEY` backed up separately.
- [ ] Uptime check on `/api/health`; System Status shows no critical items.

Built-in protections (no configuration needed): bcrypt password hashing, httpOnly SameSite cookies, sessions stored
hashed and revocable, optional TOTP 2FA with single-use recovery codes, login/2FA attempt limits shared across instances,
origin-checked state-changing requests (CSRF), per-user limits on expensive endpoints, role and company scoping on
every query, AES-256-GCM encryption of stored credentials, SSRF guard for the crawler and link checker, CSV/Excel
formula-injection escaping, Content-Security-Policy and other security headers, audit log of sensitive actions.

## 6. Upgrades and rollback

1. Take a backup (`scripts/backup.sh`, or a provider snapshot).
2. Deploy the new version; migrations apply with `prisma migrate deploy` (forward-only, transactional per migration).
3. Check `/api/health`, System Status and a quick smoke test (sign in, open a company, generate a report).

Rollback: redeploy the previous image. Migrations in this project only add tables, columns and indexes, so the
previous version keeps working on the newer schema; if a release ever needs a destructive migration, its notes will say so
and the rollback is a restore from the pre-upgrade backup.
