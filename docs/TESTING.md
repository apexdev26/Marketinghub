# Testing

## Automated

```bash
npm run typecheck                 # TypeScript, whole project
npm run build                     # production build
npm run db:local                  # terminal 1 (if not using your own Postgres)
npm start                         # terminal 2 (needs seeded DB)
BASE_URL=http://localhost:3000 npm test   # terminal 3
```

`tests/api.test.ts` (Node test runner) covers, against the running app with seed data:

| Area | Checks |
|---|---|
| Auth | unauthenticated 401, generic error for bad password, CSRF cross-origin block |
| Data isolation | company lists per role; member gets 404 for another company's company/task; member task list only contains own companies; exports don't leak other companies |
| Permissions | members cannot create companies/projects/users, approve, complete directly, reassign or delete; members can only create tasks for themselves inside assigned projects; managers cannot edit/delete companies outside scope; integrations admin-only |
| Validation | 422 with field-level details |
| Workflow | create → notify assignee → start → comment → submit → reject (revision) → resubmit → approve → progress 100 → activity history → audit log entry → delete |
| Secrets | credentials saved, never returned in plaintext, only masked hint |
| Jobs | cron endpoint requires secret |

Phase 1 result: **22/22 passing** — the original 14 plus 8 regression tests (`review#…`) added after the
Phase 1 security & correctness review: project-scope widening via `companyId`, colleague-profile leaks,
open redirect on login, manager visibility of other companies' integrations, reviewer validation, team-edit
rights, invalid query params, calendar-day deadlines / impossible dates / partial-update field preservation.

### Phase 3 — Google end-to-end (`tests/google.test.ts`, 9 tests)

Uses a **test-only mock of the Google APIs** so the full flow runs without real credentials:

```bash
npm run build
npm run mock:google                                   # terminal A — mock on :3199
node scripts/start-google-mock-instance.mjs           # terminal B — app on :3101 wired to the mock
npm run test:google                                   # terminal C
```

Covers: OAuth state/PKCE (missing/forged state rejected, non-admins blocked), encrypted token storage, GA4
discover→link→sync→report (exact users, keyEvents→conversions fallback), Search Console sync, weighted
metrics and every opportunity type, URL inspection, opportunity→task with origin, Business Profile sync
(translation stripping), review reply approval → publish to Google, member/other-company restrictions,
description update rules, token refresh and revoked-token → EXPIRED, manual source CSV import (MANUAL
label), disconnect keeps history. All data lives in a temporary company deleted after the run.

After the Phase 3 review the Google suite has **13 tests** (+4 `review3` regressions: comparisons only when both
periods are synced and GA4 engagement uses activeUsers; frozen reply text under approval, no review takeover, no
member self-published replies; manual-import rules incl. auth-before-parse, inferred breakdowns, duplicates and
query-only totals; Google-only disconnect that doesn't revoke a shared grant + fixed callback error messages).

Totals after Phase 3 review: **65 automated tests** (22 platform + 23 SEO + 7 unit + 13 Google), all passing.

### Phase 4 — Social & Ads end-to-end (`tests/social-ads.test.ts`, 9 tests)

Uses a **test-only mock of the Meta Graph / Marketing API** (`scripts/mock-meta.mjs`, :3198 — it rejects calls
without a correct `appsecret_proof`) plus Google Ads routes in the Google mock:

```bash
npm run build
npm run mock:meta                                     # terminal A — :3198
npm run mock:google                                   # terminal B — :3199
node scripts/start-google-mock-instance.mjs           # terminal C — app on :3101 wired to both mocks
npm run test:integrations                             # Google + Social/Ads suites, one after the other
```

Covers: Meta login (admin-only, signed/forged state, long-lived token stored encrypted, ~60-day expiry), page
discovery across Business Portfolios, server-side page tokens (never in any response), insights with fallback from
retired metrics and exact Pacific-day mapping, follower growth, imported posts; calendar workflow (member drafts,
self-assignment only, no past scheduling, frozen while pending, reject needs a note, other-company managers get
404, scheduled publish by the job exactly once); byte-sniffed media, multi-photo posts, atomic publish claim under
concurrent clicks, approval reset on content edits (not on time-only edits), clear failure on a read-only page;
manual accounts (approval still required, record-as-published, manual metrics, CSV import with real row numbers,
engagement-rate formula); Meta Ads totals vs the mock's expected sums (leads and purchases not double-counted,
minor-unit budgets, archived campaign spend kept, insights paging); Google Ads MCC discovery with
`login-customer-id`, GAQL paging, micros, Quality Score only where reported, search terms; budget alerts once per
threshold; the generic integrations API can't create/clobber OAuth connections; disconnect detaches pages (history
kept, labelled stale) and only revokes an unshared token; system-user tokens and expiry warnings.
Both mocks expose `/__reset`; the suites call it first so repeated runs against long-running mocks are deterministic.

Unit tests grew to **8** (+ Meta mappers, Google Ads mappers/KPIs, media sniffing) and `tests/api.test.ts`
`review#S6` now also asserts the OAuth-provider guard.

Totals after Phase 4: **77 automated tests** (22 platform + 23 SEO + 8 unit + 2 SSRF + 13 Google + 9 Social/Ads), all passing.

### Phase 4 review regressions

After the Phase 4 security & correctness review: `tests/social-ads.test.ts` has **10 tests** (+1 `review4`) and the unit
suite **9** (+ manual-import month validation; DST start/end days for Page insights added to the Meta mapper test).
`review4` covers: video posts store the feed post id from the video's `post_id` (the mock now answers `/videos` with a
video id like the real API) so sync doesn't import a duplicate; a title edit on an approved video post resets approval;
approval refused when the post was withdrawn/edited/resubmitted after the reviewer opened it (`submittedAt` check);
no self-approval by a manager while another reviewer exists; a scheduled post more than 6 h late goes back to APPROVED
instead of being published; `products=constructor` / `job=constructor` rejected; bogus status filter ignored. The
Social suite also asserts that manual ad imports without Impressions/Clicks are rejected, OAuth callback errors travel as
codes only, and archived-campaign spend is fetched via the `effective_status` filter (the mock only returns it then).
Checked by hand: a 15 MB video upload succeeds (it failed before at Next's 10 MB middleware body limit) and a 120 MB body
gets 413.

Totals after Phase 4 review: **79 automated tests** (22 platform + 23 SEO + 9 unit + 2 SSRF + 13 Google + 10 Social/Ads), all passing.

### Phase 5 — Competitor intelligence (`tests/competitors.test.ts`, 9 tests)

Uses `scripts/mock-seo.mjs` (:3197 — DataForSEO Labs/Backlinks/SERP incl. Google Ads Transparency data, checks Basic
auth and that ranked keywords are requested by estimated traffic, plus a fake competitor website) and the Ad Library
route of `scripts/mock-meta.mjs`:

```bash
npm run build
npm run mock:seo                                      # terminal A — :3197
npm run mock:meta                                     # terminal B — :3198
npm run mock:google                                   # terminal C — :3199
node scripts/start-google-mock-instance.mjs           # terminal D — app on :3101 wired to all three
npm run test:integrations                             # Google + Social/Ads + Competitors, one after the other
```

Covers: competitor CRUD (manager-only, domain normalisation, own-site/duplicate/invalid rejected, other companies get
404); provider research stored with provenance (members can't spend credits, only the company's own sites and
competitors can be researched, provider totals not page counts); keyword gap classification and "add to tracking"
with provenance; competitor SERP positions captured from our own rank check; website & content scan (sitemap
cadence, sampled pages, robots.txt Disallow respected); backlink checker (truncation flag, follow/new/lost, filters,
URL vs domain targets), link gap (requires our own check; lost links excluded) → outreach prospects; Ahrefs export
import with real row numbers; Meta Ad Library paging, no tokenised snapshot URL stored, spend only from Meta's
published ranges, template placeholders dropped, themes survive re-sync, synced content read-only; Transparency
Center ads; daily job announces new ads to the manager; manual snapshots and Semrush keyword import labelled manual;
deleting a competitor removes its ads/ranks but keeps domain research.

Unit tests: **10** (+ domain normalisation, backlink targets, gap classification, messaging terms).

Totals after Phase 5: **89 automated tests** (22 platform + 23 SEO + 10 unit + 2 SSRF + 13 Google + 10 Social/Ads + 9 Competitors), all passing.

### Phase 6 — AI assistant & AEO (`tests/ai-aeo.test.ts`, 5 tests)

The mock `scripts/mock-seo.mjs` also serves the OpenAI Responses, Anthropic Messages, Gemini generateContent and
Perplexity Sonar APIs (`/ai/<provider>/…`, keys checked, every request recorded at `/__ai-calls`) plus DataForSEO AI
Overview / AI Mode results; the :3101 instance points `AI_API_BASE_OVERRIDE` at it. Same setup as above, then
`npm run test:integrations` (now Google + Social/Ads + Competitors + AI/AEO).

Covers: provider catalogue without keys; drafts built from platform data (live page fetch) with the grounding / anti-
injection system prompt, effort and refusal-fallback settings verified on the actual Claude request, no credentials
in prompts; author edits, frozen while pending, members can't approve, stale-page approval refused, four-eyes for
managers (Super Admins exempt); apply only approved text (page title updated, unrelated values and actions refused,
applied drafts kept); Gemini and OpenAI drafts, captions → calendar draft, AEO questions → tracked prompts, reporting
context says "not connected" instead of inventing data, input guardrails (unknown task, missing input, off-domain URL,
other companies, Perplexity not a writer); AI review reply → reply draft in the review's approval flow; AEO checks
on six engines with exact mention/citation/competitor detection (Gemini redirect URIs attributed to the real domain,
"no AI Overview" recorded as not answered), manual Copilot result, dashboard rates, share of voice, citation-source
owners, topics, members can't trigger paid checks, weekly job alerts the manager when visibility flips.

Unit tests: **11** (+ AEO detection incl. word boundaries, legal suffixes, lookalike domains; draft text helpers).

Totals after Phase 6: **95 automated tests** (22 platform + 23 SEO + 11 unit + 2 SSRF + 13 Google + 10 Social/Ads + 9 Competitors + 5 AI/AEO), all passing.

### Phase 7 — Reporting (`tests/reports.test.ts`, 8 tests)

Runs on the :3101 instance; emails are captured by the seo mock (`MAIL_CAPTURE_URL` → `/__mail`) instead of being sent.
`npm run test:reports`, or `npm run test:integrations` (now Google + Social/Ads + Competitors + AI/AEO + Reports).

Covers: catalogue (17 types, 6 scopes, 6 periods); company report with seeded tasks and backlinks — completed /
previous period / pending / overdue, employee-wise contributions, unconnected channels state why instead of numbers;
website, project, campaign and custom-period scopes filter correctly; validation (end before start, foreign website,
unknown type); members can't open a manager's report and their own report only counts the tasks they can see;
employee reports (members only about themselves, the employee can read one about them) and all-company reports
(managers; creator and Super Admins only); PDF / Excel / CSV downloads (content type, magic bytes, file name, change
column, formula-injection prefix); AI summary from numbers only (no task text), not in exports until approved, send
queued until approval, reviewers notified, four-eyes, delivered on approval (one email per recipient, three
attachments, link to the report), a replaced draft can't overwrite the summary; schedules (members and all-company
restrictions, validation, Monday 06:00 UTC next run, run now → emailed CSV, custom 14-day interval with AI summary →
waits for approval, hourly job runs due schedules and skips paused ones); deleting reports.

Unit tests: **12** (+ report periods incl. leap years and year boundaries, schedule run times, value/change formatting,
CSV export escaping).

Totals after Phase 7: **104 automated tests** (22 platform + 23 SEO + 12 unit + 2 SSRF + 13 Google + 10 Social/Ads + 9 Competitors + 5 AI/AEO + 8 Reports), all passing.

### Phase 8 — security, API & role-permission tests (`tests/security.test.ts`, 11 tests)

Part of `npm test` (against `BASE_URL`, seeded demo users); `npm run test:security` alone. Routes and pages are
discovered from `app/`, so every new endpoint is covered automatically.

| Check | How |
|---|---|
| Authentication on every endpoint | each method of each private API route → 401 anonymously **and** with a forged session cookie (proves every handler checks the session itself, not only the middleware). OAuth callbacks may instead redirect to `/login` |
| CSRF | every POST/PATCH/PUT/DELETE with a foreign or opaque `Origin` → 403 |
| Robustness | a member probes every method with unknown ids, malformed JSON, wrong types, a 100 kB string and hostile query params (`page=-1`, `pageSize=99999`, `sort=__proto__`) → never 500; upload endpoints answer 400 to non-multipart bodies |
| IDOR | real ids (from the database) of 16 record types in companies the member doesn't belong to → GET/PATCH/DELETE refused; `?companyId=` filters can't widen scope |
| Secret leakage | every list endpoint for admin, manager and member + user/me/integrations/system details scanned for password hashes, token hashes, 2FA secrets/recovery hashes, OAuth tokens, encrypted payloads, mock provider keys |
| Role × page matrix | 4 users × every page → rendered/redirected, never 500; System Status, report schedules and integrations refuse members/managers as designed |
| Headers | CSP, HSTS, X-Frame-Options, nosniff, no `X-Powered-By`; health exposes nothing sensitive |
| 2FA | setup needs the password, secret stored encrypted, enabling needs a valid code and signs out other sessions, password alone then returns a ticket (not a session), wrong code refused, single-use tickets, code replay refused, recovery codes single-use and stored hashed, 8 attempts per 15 min (stored in the DB), session list/revoke (not others' sessions), Super Admin reset (audited, signs out) |
| Login lockout | 10 failures lock the account even for the right password, same error for unknown accounts, counter stored in PostgreSQL |

Fixed by this suite: an upload endpoint (and five others) answered 500 to non-multipart bodies; an audit-export route
rejected unknown actions before checking the session.

**S3 storage**: the :3101 test instance now runs with `STORAGE_DRIVER=s3` against a mock S3 endpoint in
`scripts/mock-seo.mjs` (`/s3/<bucket>/<key>`, SigV4 credential checked, `/__s3` lists objects and calls), so every
upload in the integration suites (social media, screenshots…) goes through the S3 driver.

**Load test** (`scripts/perf.ts seed | measure | clean`): 300 companies, 30 users, 600 websites, 900 projects, 30,000
tasks, 45,000 backlinks, 18,000 keywords with 144,000 rankings, 6,000 citations, 45,000 audit entries. Median times
on a laptop (production build): every page and list API ≤ 0.3 s (most 10–50 ms) for a Super Admin seeing all 300
companies and for a member; 30,000-task CSV export 0.5 s; all-company "complete" report 1.1 s (sections built 4 at a
time). Indexes added for the queries that grow without bound (audit log by date, notifications per user by date,
completed tasks per company, backlinks per company by update date, reports per creator).

Unit tests: **13** (+ TOTP against the RFC 6238 test vectors, clock-drift window, replay protection, recovery-code format).

Totals after Phase 8: **116 automated tests** — `npm test` 71 (13 unit + 2 SSRF + 22 platform + 23 SEO + 11 security) and
`npm run test:integrations` 45 (13 Google + 10 Social/Ads + 9 Competitors + 5 AI/AEO + 8 Reports), all passing.
CI (`.github/workflows/ci.yml`) runs typecheck, build, migrations, seed and both commands on every push/PR.

### Review of Phases 5–8 (independent code review, all findings verified before fixing)

Fixed, with regression tests where behaviour is observable:

| Area | Problem | Fix |
|---|---|---|
| Reports / AI | AI summaries of all-company or cross-company employee reports were filed under the first company — that company's members could read every client's numbers and its manager could approve the email | Such drafts have no company: only the creator and Super Admins see them, only a Super Admin approves |
| Reports | Employee report without a company covered every company the requester could see (and their website audits) | Only the companies the person works in; audits left out |
| Reports | "Links lost" re-counted old losses every time a lost link was re-checked | New `lostAt` date (verification / manual status), backfilled |
| Reports | Search Console lags 2–3 days → every weekly email showed a false drop | Previous period truncated to the same days, with a note |
| Reports | Schedules kept running after the creator was demoted; "Run now" + the hourly job could send twice; a partial send then resent to everyone; rejected summaries left emails waiting silently | Creator's role re-checked; runs claimed atomically; only unsent recipients kept; rejection shown on report and schedule |
| Reports | Unbounded keyword-history / review / backlink queries | Bounded or aggregated in SQL |
| AI | A manager could rewrite someone's draft and approve it (four-eyes bypass) | `editedById` — whoever rewrote it can't approve either |
| AI | Untrusted page/review text could close the `<data>` block (prompt injection); applied values were the client's re-cased copy; an approved caption could go to another company's account; double "apply" | `<` escaped; the approved line itself is stored; account checked; guarded apply with history |
| AEO | Questions with no configured engine blocked the weekly queue; "no answer shown" produced false "no longer mentions" alerts; members could add 300 auto-checked (billed) questions; "Plumbing Co" matched every "plumbing"; acme.com matched acme.com.au; a cut-off Claude answer counted as "not mentioned"; redirects could leave the allowed sites | Queue moves on; flips only between real answers; members' questions start paused; generic one-word variants dropped; domain boundary; incomplete answers recorded as failed checks; final URL checked |
| Competitors | A backlink check was "completed" before its data existed (link gap then listed sites already linking to you); imports not atomic | RUNNING → COMPLETED; import in one transaction |
| Competitors | Overview froze on the 120th-oldest snapshot; a newer partial entry hid other numbers; a same-day refresh could null stored numbers | Newest 120; field-wise merge naming every provider (MANUAL if any part is manual); nulls never overwrite |
| Competitors | Truncated keyword lists shown as complete in the gap; columns for competitors not compared; "Nofollow" column lost to a generic "Type" column; select-all over 200 rows failed; failed ad sync recorded as synced; 500 on bad paging; duplicate scans; members editing others' manual ads; slow-drip pages kept scans open | Truncation note; max 5; header priority; 1,000 rows; only real syncs recorded; clamped paging; locked scan start; own ads only; whole-download deadline |
| Security | Without `TRUST_PROXY`, every visitor shared one per-IP bucket — 50 bad logins locked **everyone** out | Per-IP limits only with a trusted proxy; compose sets it |
| Security | Parallel password guesses all passed the check before being counted | Attempt reserved atomically before bcrypt, returned on success |
| Security | Two recovery codes used at once could restore each other; session IP spoofable via X-Forwarded-For | `array_remove` in SQL; same trusted-proxy rule |
| Operations | A crashed run blocked its job for 2 h (posts late); the scheduler held the publisher behind the hourly round; compose password with `/+@` broke the URL; scheduler container "unhealthy"; restore could half-drop; `?schema=…&sslmode=` URLs broke backups | Per-job stale limits + interrupted runs closed; two scheduler lanes; documented hex password; healthcheck disabled; `--single-transaction`; parameter-safe URL cleanup |

Not changed (low impact, noted): a known password can still lock its own account for 15 minutes (per-account limit, by
design); ad "running for N days" can overstate ads with unknown status; competitor-ad text search scans the newest 5,000 ads;
a company website set to a social-media URL counts that platform's citations as "you".

Totals after the review: **121 automated tests** — `npm test` 74 (14 unit + 2 SSRF + 22 platform + 23 SEO + 13 security)
and `npm run test:integrations` 47 (13 Google + 10 Social/Ads + 9 Competitors + 6 AI/AEO + 9 Reports), all passing.

### Email, Slack, Ahrefs, Semrush, Google Sheets (`tests/extras.test.ts`, 5 tests)

Runs on :3101 against TEST-ONLY mocks: `scripts/mock-seo.mjs` now also serves a Slack incoming webhook
(`/slack/services/…`, posts at `/__slack`), Ahrefs v3 (`/ahrefs/v3/site-explorer/…`, Bearer key checked), Semrush
(`/semrush/`, semicolon text, `ERROR …` lines) and a minimal **SMTP server on port 2525** (`/__smtp`);
`scripts/mock-google.mjs` serves Sheets API v4 (`/__sheets`). Part of `npm run test:integrations`.

Covers: SMTP saved in Settings used for the test email and app emails (password reset), password never returned,
unreachable server reported (400, connection marked ERROR), removal falls back; Slack accepts only https Slack webhook
URLs, one message per alert though several users got it, Slack control characters escaped, link to the app, task
notifications not forwarded, nothing forwarded twice, rejected webhook marks the connection ERROR; scheduled report →
"report generated" notification for its owner, forwarded to Slack; Ahrefs (three calls, Bearer, date, target, country
from the company) and Semrush (database from the company) metrics stored per provider with their scales, cents → USD,
managers only, wrong key → 502 with the provider's message, unknown domain stored as no data; Google Sheets — narrow
`drive.file` scope, export creates the spreadsheet with a Summary sheet and RAW values, audited, members can't, a
multi-company report is refused, no connection → clear message.

Totals now: **126 automated tests** — `npm test` 74 and `npm run test:integrations` 52, all passing.

### Unit tests (no server)

`npx tsx --conditions=react-server --test tests/units.test.ts tests/ssrf.test.ts` — SSRF address classifier
(28 private/reserved notations incl. IPv4-mapped/compat/NAT64/6to4 IPv6, unparseable input denied), import
number parsing, header mapping, and which link-check results count as inconclusive.

### Phase 2 review regressions

After the Phase 2 review, `tests/seo.test.ts` grew to **23 tests** (`review2#…` security, `review2c` correctness):
IPv6-mapped loopback blocked, no cross-company keywords on the page workspace, import can't attach other
companies' websites/projects, members can't act on colleagues' records, non-http URLs rejected, Excel
date/label/number import with real row numbers and in-file duplicates, no duplicate keywords without a
website, rank history recomputation, NUL-byte search and `companyId=all`.

Totals: **50 automated tests** (22 platform + 23 SEO + 5 unit), all passing.

### Phase 2 — `tests/seo.test.ts` (originally 14 tests)

Run with `BASE_URL=http://localhost:3000 npx tsx --test tests/seo.test.ts` (requires `npm run db:seed:seo`).
Covers: per-company scoping of every SEO list + foreign `companyId` rejection; validation, derived referring
domain, auto status dates and duplicate protection; member rules (own/unassigned records only, self-assign,
no delete); CSV import dry-run/mapping/aliases/reference resolution/upsert; required-column errors; scoped
exports; manual rank history; provider actions fail clearly when unconfigured (no fabricated data);
checklist workflow; **SSRF blocking** (loopback & cloud-metadata addresses); audit permissions; and a
**live crawl + page analysis of example.com** (set `SKIP_NETWORK=1` to skip internet tests).

## Manual role smoke test (run after every phase)

1. **Super Admin** (`admin@…`): create company → add website → create project with team → create task assigned to a member → open Integrations, save a PageSpeed key → check audit log shows each step with before/after values.
2. **Manager** (`priya.manager@…`): only Brightsmile + Apex visible; approve a task from *Approvals*; request a revision with a note; edit project team.
3. **Team Member** (`leo@…`): dashboard shows personal KPIs; start a task, move the progress slider, log hours, upload a screenshot, submit for approval; confirm no Approvals/Integrations menu and no access to Northwind URLs.
4. Company selector in the top bar filters dashboard, tasks, projects and activity.
5. Mobile width (375 px): sidebar becomes a drawer; no horizontal page scroll.
6. Trigger jobs (`npm run jobs:run`) and confirm deadline/overdue notifications appear.
