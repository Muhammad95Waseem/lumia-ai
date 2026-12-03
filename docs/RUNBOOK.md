# Lumia AI runbook

For the person who deploys and operates Lumia AI. Sources: TD sections 9, 13, 14, 15; Architecture sections 15, 17, 19, 20; PRD section 10. Items that could not be checked without a live project are marked `UNVERIFIED` with the command that checks them.

## 1. The three secret stores

Vercel environment variables (Sensitive type for secrets), GitHub Actions secrets, and the team's password manager. No other secrets manager is used. The application has no database password: it reaches PostgreSQL through the Supabase API with the secret key. Only CI holds a direct connection string.

## 2. Deploy order

1. **Accounts and projects.** GitHub repository with this tree; Vercel (Hobby) with the repository connected; two Supabase projects, `lumia-dev` and `lumia-prod`; a Google AI Studio project owned by the team with a Gemini key.
2. **Commit the lockfiles** once: `cd api && uv lock`, `cd web && npm install`, then commit `api/uv.lock` and `web/package-lock.json`.
3. **Prepare Supabase** (section 4 lists every dashboard setting). Apply the migrations to `lumia-dev` first (`supabase link --project-ref <dev-ref>` then `supabase db push`), run the SQL tests against it (section 5), then repeat for `lumia-prod`. Invite every person who must receive email as a member of the Supabase team (D-3).
4. **Create `lumia-api`** on Vercel: Root Directory `api`, FastAPI preset, region nearest Supabase. Set every variable of section 3.1 for Production and Preview. Deploy and open `/api/health`.
5. **Create `lumia-web`**: Root Directory `web`, variables of section 3.2, `NEXT_PUBLIC_API_URL` = the `lumia-api` URL. Deploy.
6. **Confirm OIDC** is enabled in the `lumia-api` project settings (the default). It authenticates Vercel Sandbox.
7. **GitHub secrets** (section 3.3). Run `snapshot.yml` once; confirm `SANDBOX_SNAPSHOT_ID` appears in `lumia-api`; redeploy.
8. **CORS.** Put the `lumia-web` URL in `ALLOWED_ORIGINS`; redeploy `lumia-api`.
9. **Verify** (Architecture 15.7): sign up with a team address, confirm the email arrives, log in, stream a chat message, run Python, Java and C++ tests, submit a network-calling program and confirm it fails, generate a short course and refresh mid-way.
10. **Operations.** Confirm the daily cron in the Vercel dashboard; run `backup.yml` and `keepalive.yml` once with "Run workflow"; add the Sentry DSNs if used.
11. **Release gate.** Close the gates in section 9, then the PRD 10.3 list.

`main` is protected: a merge needs a green CI run. Merging to `main` applies migrations to production first, then Vercel promotes both projects (Architecture 15.8). Migrations are forward only and must be backwards compatible with the running code.

## 3. Environment variables

"Exposure risk" is what an attacker gains if the value leaks. Values are set in the dashboard or CLI, never in `vercel.json`, build scripts or the repository. Preview deployments get development values only. Production, Preview and Development use different values.

### 3.1 Project `lumia-api` (Python)

| Variable | Storage | Accessed by | Exposure risk |
|---|---|---|---|
| `APP_ENV` (`local`, `preview`, `production`) | Vercel variable | `app/config.py` | Wrong environment behaviour |
| `ALLOWED_ORIGINS` (JSON list of exact origins) | Vercel variable | `app/config.py`, CORS | Open CORS if it contains `*` or `http://` in production (rejected at start-up) |
| `SUPABASE_URL` | Vercel variable | `app/config.py` (derives JWKS URL and issuer) | None (public) |
| `SUPABASE_SECRET_KEY` (`sb_secret_…`) | Vercel **Sensitive** | the FastAPI lifespan that creates the database client | Full read and write on every table, bypassing RLS |
| `GEMINI_API_KEY` | Vercel **Sensitive** | `app/gemini.py` only | Quota theft and cost; prompt history under the team's Google project |
| `GEMINI_MODEL` | Vercel variable | `app/config.py` | Wrong model |
| `GEMINI_DAILY_CEILING` (default 500) | Vercel variable | `app/limits.py` | Wrong limits |
| `SANDBOX_SNAPSHOT_ID`, `SANDBOX_SNAPSHOT_PREVIOUS` | Vercel variable, written by `snapshot.yml` | `app/sandbox.py` | None beyond creating sandboxes from the image |
| `SANDBOX_MAX_CONCURRENT` (default 2) | Vercel variable | `app/limits.py`, `app/sandbox.py` | Quota use |
| `MAX_COURSES_IN_PROGRESS` (3), `MAX_COURSES_STORED` (10) | Vercel variable | `app/limits.py` | Storage use |
| `LIMIT_<ACTIVITY>_DAILY`, `LIMIT_<ACTIVITY>_WEEKLY` (`CHAT`, `QUIZ_GEN`, `QUIZ_ATTEMPT`, `TASK_GEN`, `RUN`, `SUBMIT`, `COURSE_GEN`, `INSIGHTS`), `LIMIT_RUN_MINUTE` (10), `LIMIT_SUBMIT_MINUTE` (6) | Vercel variable | `app/limits.py` | Quota exhaustion |
| `CRON_SECRET` (at least 32 characters) | Vercel **Sensitive** | Vercel Cron (sender), cron route (verifier) | Anyone holding it can trigger maintenance |
| `INTERNAL_API_SECRET` (at least 32 characters; same value as in `lumia-web`) | Vercel **Sensitive** | `require_internal` (verifier) | Anyone holding it can run internal steps |
| `WORKFLOW_START_SECRET` (SD9; same value as in `lumia-web`) | Vercel **Sensitive** | `jobs.start_workflow` (sender) | Anyone holding it can start workflows |
| `WEB_INTERNAL_URL` (SD9) | Vercel variable | `jobs.start_workflow` (base URL of `lumia-web`) | None (an address); a wrong value starts workflows on the wrong host |
| `SENTRY_DSN` (optional) | Vercel variable | error reporting | Spam events only |
| `VERCEL_OIDC_TOKEN`, `VERCEL_ENV`, `VERCEL_URL` | Injected by Vercel | Sandbox SDK | Sandbox creation under the project; never set by hand, never logged |

Start-up validation (TD 9.6) refuses to start on a missing or malformed value and names the variable, never its value. `WORKFLOW_START_SECRET` and `WEB_INTERNAL_URL` are new required settings: `UNVERIFIED` that Agent 2's `Settings` enforces a 32-character minimum for the former.

### 3.2 Project `lumia-web` (Next.js)

| Variable | Storage | Accessed by | Exposure risk |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel public variable | Browser, Next.js server | None (public) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`) | Vercel public variable | Browser, Next.js server | Public by design; RLS and revoked grants make it harmless; never used for writes |
| `NEXT_PUBLIC_API_URL` | Vercel public variable | Browser | None (public) |
| `API_INTERNAL_URL` | Vercel variable (server) | Workflow steps | None (an address) |
| `INTERNAL_API_SECRET` (same value as in `lumia-api`) | Vercel **Sensitive** | Workflow steps (caller) | Anyone holding it can run internal steps |
| `WORKFLOW_START_SECRET` (same value as in `lumia-api`) | Vercel **Sensitive** | Workflow start routes (verifier of `x-workflow-secret`) | Anyone holding it can start workflows |
| `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN` (optional) | Vercel variable | Error reporting | Spam events only |

A secret never begins with `NEXT_PUBLIC_`. CI fails the build if a `NEXT_PUBLIC_` name contains `SECRET`, `KEY` (other than `PUBLISHABLE_KEY`), `TOKEN` or `PASSWORD`, or if a secret value appears in `.next/static`.

### 3.3 GitHub Actions secrets

| Secret | Accessed by | Exposure risk | Protection |
|---|---|---|---|
| `SUPABASE_DB_URL_PROD` | `backup.yml`, `keepalive.yml` | Production database access | Use the **session pooler** string (see section 9, item 4); never exposed to pull requests from forks |
| `BACKUP_ENCRYPTION_KEY` | `backup.yml` | Decryption of backups | Also stored in the team's password manager; losing it makes backups unreadable |
| `SUPABASE_ACCESS_TOKEN` | Migration job on `main` | Production database access | Scoped token; rotated yearly |
| `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` | `snapshot.yml` (Agent 4) | Control of the Vercel project | Scoped token; rotated yearly |
| `GITLEAKS_LICENSE` | `ci.yml` secret scan | None | Needed only when the repository belongs to an organisation |

CI test values in `ci.yml` are dummies, not credentials.

## 4. Supabase project settings (lumia-dev and lumia-prod)

`supabase/config.toml` configures the **local** stack only. On the hosted projects set, in the dashboard (UNVERIFIED whether `supabase config push` can apply them; check with `supabase config push --help` before relying on it):

- Email and password provider on; **Confirm email** on; built-in email service with no custom SMTP; magic link, invite, email-change, reauthentication and security-notification emails off.
- Password policy: at least 8 characters, lower, upper, digits, symbols; leaked-password protection on if the plan offers it; **Secure password change** on.
- CAPTCHA on sign-up and recovery.
- **JWT Signing Keys: asymmetric** (gate IG-2).
- Site URL = the production `lumia-web` URL. Redirect allow-list: `https://<production-domain>/auth/confirm`, `http://localhost:3000/**`, `https://*-<team-slug>.vercel.app/**`. Never a bare wildcard domain.
- Email templates: paste `supabase/templates/confirm.html` and `recovery.html` (Agent 5).
- Team membership: invite every address that must receive email.
- **OTP length and expiry.** Local values are in `supabase/config.toml` only: `otp_length = 6`, `otp_expiry = 3600`. Set the same on the hosted projects. **Agent 5's `OtpInput` assumes 6 digits**; if the length changes, change it in `config.toml`, in the dashboard and in `OtpInput` together. `UNVERIFIED`: the PRD pages available to this delivery gave no number.

## 5. Migrations

Files are `supabase/migrations/00NN_<name>.sql`, applied in file-name order, forward only, never edited after merge.

| Range | Owner | Content |
|---|---|---|
| `0001`–`0003` | Agent 1 | Baseline: schema, functions, security (TD Appendices A to C, verbatim) |
| `0010`–`0019` | Agent 2 | Dashboard and core additions (`topic_match_jobs` owner select, `topic_evidence` columns) |
| `0020`–`0029` | Agent 1 | Proven baseline fixes. `0020_tenant_integrity.sql` closes five single-column foreign keys |
| `0030`–`0039` | Agent 3 | Courses and AI additions (`courses.percent_complete`, `coding_task_defs.difficulty`) |
| `0040`–`0049` | Agent 4 | Sandbox and quiz additions |

The ranges sort after `0003` and are written not to depend on each other; Agent 3 and Agent 4 build on the `0020` result. The CLI applies them in order: `supabase db reset` (local), `supabase db push` (hosted). On a plain PostgreSQL:

```bash
psql -d "$DB" -v ON_ERROR_STOP=1 -q -f supabase/tests/stub_supabase.sql       # plain PostgreSQL only, never on Supabase
for f in $(ls supabase/migrations/*.sql | LC_ALL=C sort); do psql -d "$DB" -v ON_ERROR_STOP=1 -q -f "$f"; done
for f in $(ls supabase/tests/*.sql | LC_ALL=C sort | grep -v stub_supabase | grep -v /9000_); do psql -d "$DB" -v ON_ERROR_STOP=1 -q -f "$f"; done
psql -d "$DB" -v ON_ERROR_STOP=1 -tA -f supabase/tests/9000_tests.sql           # ends with ALL DATABASE TESTS PASSED
```

`9000_tests.sql` asserts that `ephemeral_sessions` is empty after purge and inserts fixed users, so run it on a database without leftover ephemeral rows. Never run `seed.sql` in production.

## 6. Key rotation (TD 9.7)

| Secret | Every | Procedure |
|---|---|---|
| Gemini key | 6 months, and on suspicion | Create a new key in Google AI Studio; set it in Vercel (`lumia-api`); redeploy; delete the old key |
| Supabase secret key | 6 months, and on suspicion | Create a new secret key in the dashboard; set `SUPABASE_SECRET_KEY`; redeploy; then revoke the old one |
| `INTERNAL_API_SECRET`, `CRON_SECRET`, `WORKFLOW_START_SECRET` | 6 months, and on suspicion | `openssl rand -hex 32` for each. `INTERNAL_API_SECRET` and `WORKFLOW_START_SECRET` exist in **both** projects: update both, then redeploy both. `CRON_SECRET` exists only in `lumia-api` |
| CI tokens | Yearly, and on suspicion | Create a new scoped token; update the GitHub secret; delete the old token |
| Backup key | Yearly | Keep the old key until the backups encrypted with it expire (30 days), or re-encrypt them |

Use a different value per environment. A leaked secret is rotated, not just removed from history.

## 7. Backup and restore

`backup.yml` runs daily at 02:17 UTC: `pg_dump` (custom format; schemas `public` and `auth`) of production, a readability check, GPG AES-256 symmetric encryption with `BACKUP_ENCRYPTION_KEY`, one artifact `lumia-backup` kept 30 days (recovery point 24 h, matching PRD SEC-19/SEC-16).

**Restore drill (before the demonstration).** `UNVERIFIED` until run. Scratch target on a plain PostgreSQL 16, where you are superuser:

```bash
gh run download --name lumia-backup                       # or download the artifact in the Actions tab
gpg --batch --pinentry-mode loopback --passphrase-fd 0 --decrypt -o lumia.dump lumia-*.dump.gpg <<< "$BACKUP_ENCRYPTION_KEY"
createdb lumia_restore
psql -d lumia_restore -v ON_ERROR_STOP=1 -q -f supabase/tests/stub_supabase.sql
for f in $(ls supabase/migrations/*.sql | LC_ALL=C sort); do psql -d lumia_restore -v ON_ERROR_STOP=1 -q -f "$f"; done
pg_restore --data-only --disable-triggers --no-owner -d lumia_restore lumia.dump
psql -d lumia_restore -c "select (select count(*) from auth.users) users, (select count(*) from public.profiles) profiles"
```

`--disable-triggers` keeps `on_auth_user_created` from creating duplicate profiles while `auth.users` loads. Check that row counts match production and that the RLS tests still pass. **Restoring into a hosted Supabase project** needs the same data-only restore with triggers off; the `postgres` role there may not be a superuser, so `--disable-triggers` can fail. `UNVERIFIED`: try it on a scratch hosted project; the fallback is `psql -c "set session_replication_role = replica"` in the same session if that role is allowed. Record what works here.

Backups are encrypted at rest by the key; a lost key means unreadable backups (stored twice). Deleting a user leaves their data in backups for at most 30 days.

## 8. When a free-tier quota is reached (Architecture 17)

| Symptom | Cause | Action |
|---|---|---|
| "AI is busy. Retry in a minute." | Gemini returned 429 below the application limit | Wait; the request was refunded. If frequent, read the real ceiling in AI Studio (gate G2) |
| "Lumia AI is at capacity right now" | Global Gemini counter reached 0.8 × ceiling for the Pacific day | Resets at midnight Pacific. Set `GEMINI_DAILY_CEILING=R` and scale each Gemini-dependent `LIMIT_*` by R ÷ 500 (rounded down); redeploy `lumia-api` |
| "Daily/Weekly limit reached" for a user | Per-user allowance | Resets 00:00 UTC (week: Monday 00:00 UTC). Lower or raise `LIMIT_*` and redeploy |
| "Code execution is temporarily unavailable" | Sandbox month guard at 80% (4,000 creations, 4 CPU-hours, 336 GB-hours) | Chat, quizzes and courses keep working. Read `usage_quotas` where `owner='global'` and `window_key='mo:YYYY-MM'`; wait for the next month or lower `LIMIT_RUN_*` and `LIMIT_SUBMIT_*` |
| "Code execution is busy, try again" | Both sandboxes held for 30 s | Retry; check `job_slots` for stale rows (they expire in minutes) |
| More than two people active | Allowances assume 2 active users | Multiply every per-user `LIMIT_*` by 2 ÷ n |
| Sign-up emails not arriving | Built-in email: team addresses only, 2 per hour project-wide | Invite the address to the Supabase team; register at most two accounts per hour; do not use recovery while registering |
| Database near 500 MB | About 10 MB a month for two users | Alert at 70%; check `pg_database_size`; delete old chats or courses |
| Supabase project paused | Low activity for a week | Resume in the dashboard (within a year). `keepalive.yml` and the daily backup prevent it. GitHub **disables scheduled workflows after 60 days without repository activity** on public repositories: make a commit or re-enable them in the Actions tab |
| Vercel feature paused 30 days | Hobby limit | Reduce polling; check usage; wait |
| Sandbox snapshot expired | Snapshots expire | Run `snapshot.yml`; or set `SANDBOX_SNAPSHOT_ID` back to `SANDBOX_SNAPSHOT_PREVIOUS` and redeploy |
| Job backlog or dead letters | Workflow failures | Query `jobs` and `topic_match_jobs` for `status in ('failed','dead')`; fix the cause; requeue by setting `status='queued'` |

## 9. Unverified items and gates

### 9.1 Implementation gates (TD 15) and Architecture gates

| Gate | Confirm | How to check |
|---|---|---|
| IG-1 | `supabase-py` accepts an `sb_secret_` key for table calls and `rpc` | Script against `lumia-dev`: insert, select, call `consume_quotas`. Hold the release if it fails |
| IG-2 | Asymmetric signing keys are on; a real token verifies through the JWKS endpoint | Enable in the dashboard; log in; send the token to `GET /api/v1/limits` and expect 200 |
| IG-3 | The hosted PostgreSQL major version; migrations and SQL tests pass on it; email templates applied | `select version();` in the SQL editor; `supabase db push` to `lumia-dev`; run section 5's test commands with the dev connection string. Then set `major_version` in `config.toml` and `PG_CLIENT_MAJOR` in `backup.yml` to match |
| IG-4 | Gemini accepts each response schema; real per-model limits | One real call per schema; read AI Studio (also G2) |
| IG-5 | A real sandbox runs from the snapshot with the parameters of TD 8.2 and cannot reach the network | Run the live test of TD 13.8 (Agent 4) |
| IG-6 | The Vercel Python runtime accepts Python 3.13, the entrypoint, `uv.lock` and `maxDuration`; `/api` routes resolve; 60 s SSE streams with heartbeats work (also G3, G4) | Deploy a hello-world preview first; fallback Python 3.12 |
| IG-7 | `workflow` 5.4.0 on Hobby: directives, step limits, retries (also G8) | Build one two-step workflow on a preview; fallback is a table-backed job runner driven by the browser poll and the daily cron |
| IG-8 | JDK and g++ package names; the snapshot API; snapshot expiry (also G7) | Run `snapshot.yml` once |
| G1 | Written position on the Gemini under-18 clause (D-1) | Ask Google or take advice before any launch beyond a closed demo |
| G6 | CPU per execution and per chat message | Load test with two simulated users; replace the estimates in Architecture 17.2 |
| G9 | Built-in email limits, whether a refused attempt uses the hourly allowance, error codes, default OTP expiry, whether templates can be applied by configuration | Test with a team and a non-team address on the deployed project; record results |
| G10 | GitHub Actions minutes for the repository's visibility | Check the plan limits; the `supabase-local` job is the heavy one |

### 9.2 Unverified items from the database and delivery work

1. **`supabase/config.toml` keys.** `enable_confirmations`, `secure_password_change`, `otp_length`, `otp_expiry` and the template `content_path` keys were read from the CLI reference. `major_version = 17`, `[db.seed]` and the password-policy values were written from memory of the CLI template: run `supabase start` and read any warning.
2. **Signing keys, local.** `signing_keys_path` is left unset. It expects a JSON array of JWKs in a file that must exist, and the CLI issue tracker reports local-stack failures with it. To test with a custom key: `supabase gen signing-key --algorithm ES256`, wrap the output in `[ … ]` in `supabase/signing_keys.json` (gitignored), set `signing_keys_path = "./signing_keys.json"`, then `supabase stop && supabase start`. Whether the CLI's built-in development key is asymmetric was read from a CLI source note and is `UNVERIFIED`: `supabase status` and decode an access token header (`alg` should be `ES256`).
3. **`seed.sql`** inserts into `auth.users` and `auth.identities` with the columns GoTrue expects. Check by running `supabase db reset` and logging in as `ada@example.test` / `LumiaDev#2026`.
4. **Direct connections.** `SUPABASE_DB_URL_PROD` should be the session-pooler URL because GitHub runners are IPv4-only and the direct host is, as far as documented, IPv6-only. Run `backup.yml` once with "Run workflow" to confirm it connects.
5. **`9000_tests.sql` on a real Supabase database** inserts minimal rows into `auth.users`; a real table may require more columns. The local `supabase-local` job runs it; check its first run.
6. **Action versions** in the workflows (`actions/checkout@v6`, `setup-node@v6`, `upload-artifact@v7`, `setup-uv@v8.3.2`, `supabase/setup-cli@v3`, `gitleaks-action@v2`) were read from release notes and not run. A failed "Unable to resolve action" is fixed by changing the tag. Add Dependabot for `github-actions` in the repository settings.
7. **`gen:api`** is assumed to read `docs/openapi.json`. If Agent 5's script generates the document from the running API instead, the type-drift step still works and the OpenAPI step in the `api` job checks the two agree.
8. **Local database major version.** CI runs PostgreSQL 16 (per the TD); the Supabase CLI image may be a different major version.

## 10. Monitoring (optional)

The architecture asks for a 15-minute availability check. It is not a workflow here. Register `https://<lumia-api>/api/health` with a free external uptime monitor (alert on two consecutive failures). **`/api/health` runs no database query, so it does not keep the database awake and does not prove the database works.** Keep-alive is `keepalive.yml` (Monday and Thursday) and the daily cron.

## 11. Critical journeys (PRD 10.2), checkpoint 4

Run on desktop and on a 390 px viewport: 1 sign up, verify, log in; 2 forgot password with OTP; 3 chat, Quiz mode, take the quiz, heatmap updates once; 4 Code mode, run, submit, review, replacement warning; 5 course generation to 100%; 6 subject and topic becomes Understood; 7 reminders; 8 two tabs on the Sandbox; 9 hints, solution, evidence flagged; 10 "Updating" topic status; 11 "What Lumia remembers" reset; 12 logout and Delete Account. Playwright covers them when `web/playwright.config.ts` exists.

## 12. If a secret leaks

Rotate it (section 6), redeploy, check the Supabase and Google usage pages, search the logs for its use, and record the incident in `docs/incidents.md` (date, what leaked, what was rotated, what was checked). That file is created by the team at the first incident.
