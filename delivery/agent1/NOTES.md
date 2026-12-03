# Agent 1 notes: Database & Delivery

## Summary
Delivered: the three baseline migrations and the Appendix D tests (verbatim), a forward fix `0020_tenant_integrity.sql` with a failing-then-passing test, `config.toml`, `seed.sql`, three workflows (`ci.yml`, `backup.yml`, `keepalive.yml`), `docs/RUNBOOK.md`, `docs/DATABASE.md`, `docs/ARCHITECTURE_OVERVIEW.md`, `README.md` and `.gitignore`.
Nothing was executed in this chat (no PostgreSQL, Supabase CLI or network). Every PASS below means "present and consistent with the documents", not "run".

## What every other agent must know
1. **Migration order:** `0001`–`0003`, then `0010` (Agent 2), `0020` (mine), `0030` (Agent 3), `0040` (Agent 4). Do not edit a baseline file; add forward files in your own range.
2. **`0020` adds composite keys** on `activity_completions.attempt_id`, `chat_generations` (both message ids), `topic_match_jobs.event_id` and `courses.job_id`. A row you write must reference a parent of the same `user_id`, or the insert fails. Jobs need a non-null `user_id` to be linked to a course.
3. **SQL tests** in `supabase/tests/00NN_*_tests.sql` must be self-contained (`begin … rollback`) and must not use the stub. CI runs them in file-name order before `9000_tests.sql`. `9000` asserts that `ephemeral_sessions` is empty after purge, so never leave rows there.
4. **Browser-readable tables** are the 25 listed in `docs/DATABASE.md`. A new user-owned table needs its own grant and owner policy in the same migration (contract section 6). `topic_match_jobs` is server-only until Agent 2's `0010` adds the owner select.
5. **CI calls these exact commands:** API `uv run ruff check . / ruff format --check . / mypy . / pytest --cov=app.limits --cov=app.judge --cov=app.events --cov=app.prompts`; web `npm run gen:api / typecheck / lint / build`, `npx prettier --check .`, `npm test`. A missing script fails CI.
6. **Do not put a secret in a `NEXT_PUBLIC_` name** containing `SECRET`, `KEY` (except `PUBLISHABLE_KEY`), `TOKEN` or `PASSWORD`; CI rejects it.
7. **OTP is 6 digits** (`config.toml`); Agent 5's `OtpInput` must match.

## Manifest
```
supabase/migrations/0001_schema.sql         TD Appendix A, verbatim (extracted programmatically)
supabase/migrations/0002_functions.sql      TD Appendix B, verbatim
supabase/migrations/0003_security.sql       TD Appendix C, verbatim
supabase/migrations/0020_tenant_integrity.sql   forward fix, five composite foreign keys
supabase/tests/9000_tests.sql               TD Appendix D, verbatim
supabase/tests/stub_supabase.sql            Appendix D stub, verbatim
supabase/tests/0020_tenant_integrity_tests.sql  failing-then-passing proof
supabase/config.toml
supabase/seed.sql
.github/workflows/ci.yml
.github/workflows/backup.yml
.github/workflows/keepalive.yml
docs/RUNBOOK.md
docs/ARCHITECTURE_OVERVIEW.md
docs/DATABASE.md
README.md
.gitignore
delivery/agent1/NOTES.md
```

## Acceptance checklist
| # | Item | Result | Proof |
|---|---|---|---|
| 1 | 0001–0003 apply on an empty PostgreSQL 16; `9000_tests.sql` passes | **PARTIAL: NOT EXECUTED in this chat** | This sandbox has no PostgreSQL and no network (`which psql postgres` found nothing). Files are byte-for-byte the appendix text (34 `create table`, 14 functions, last line `select 'ALL DATABASE TESTS PASSED'`). Command and expected result: `README.md` "SQL tests on a plain PostgreSQL 16"; CI job `database` runs it. The TD states the appendices ran on PostgreSQL 16 |
| 2 | `ci.yml` has database, back-end, front-end jobs and the type-drift check; `backup.yml`, `keepalive.yml` exist | PASS (not run) | `.github/workflows/*.yml`; all three parse as YAML. Jobs: `database`, `supabase-local`, `api`, `web`, `secrets`. Type-drift step: `web` job, `npm run gen:api` then `git diff --exit-code -- lib/api-types.ts` |
| 3 | `config.toml` enables confirmations and asymmetric signing; redirect list includes `/auth/confirm` | **PARTIAL** | Confirmations, secure password change, OTP, `/auth/confirm` redirect: PASS. Asymmetric signing: hosted projects via the dashboard (RUNBOOK 4, IG-2); locally left to the CLI's built-in key, with `signing_keys_path` deliberately unset (see UNVERIFIED 2) |
| 4 | RUNBOOK lists every env variable of the two projects with Storage / Accessed by / Exposure risk, and the rotation steps | PASS | `docs/RUNBOOK.md` sections 3 and 6; includes `WEB_INTERNAL_URL`, `WORKFLOW_START_SECRET` (SD9) |
| 5 | README shows the contract §2.2 tree exactly | PASS | `README.md` "Folder tree" copied verbatim, plus one line saying which extra files the README adds |
| Q3 | Each tenant-integrity gap proven and fixed in `0020` | **PARTIAL** | Five gaps identified by reading 0001; test written to fail on the baseline and pass after `0020`; CI step "Prove the 0020 tests fail on the baseline alone" enforces both. NOT executed here (no PostgreSQL) |
| — | `docs/DATABASE.md` | PASS | Names the browser-readable tables (SD8), `topic_match_jobs` status, `usage_quotas` keys incl. SD4 |

## ASSUMPTION / UNVERIFIED
**ASSUMPTION**
1. Contract names win over the TD: migrations `0001_…` not timestamped; README tree copied verbatim.
2. SQL tests run with `psql`, not `supabase test db` (that command expects pgTAP). The stub is never applied to Supabase.
3. `seed.sql` is Supabase-only; CI does not load it on the stub. Forward compatibility ("run twice") is tested with an inline fixture: apply 0001–0003, insert data, apply every later migration. Seed adds no `ephemeral_sessions`.
4. Seed data shapes: quiz options `{"id","text"}` a–d; course tests `{"input","expected"[,"visible"]}`; event payloads follow SD2. The given schemas were not in my package.
5. Coverage gate covers `app.limits`, `app.judge`, `app.events`, `app.prompts` (TD 13.2). `mypy .` follows START_HERE; the TD says `mypy app`.
6. Backups: `pg_dump` custom format of schemas `public` and `auth`, GPG AES-256 symmetric, passphrase through a pipe. The connection string is passed with `--dbname` (a masked secret on an ephemeral runner), which deviates from TD 9.5 rule 5 ("never on a command line"); libpq has no environment variable for a full URI.
7. `keepalive.yml` runs Monday and Thursday, not only weekly, so one missed run cannot cause a pause (Supabase pauses after about a week). The workflow only needs `SUPABASE_DB_URL_PROD`.
8. OTP: 6 digits, 3600 s (Q1), in `config.toml` only.
9. Playwright runs in the `web` job only when `web/playwright.config.ts` exists; `npm ci` / `uv sync --frozen` only when the lockfile exists (SD10).
10. `gen:api` reads `docs/openapi.json`. The `api` job also checks that every schema in the given `docs/openapi.json` equals the one the app generates (extra schemas tolerated).
11. `supabase-local` skips unless `workflow_dispatch` or a pull request changing `supabase/**` (Q5).
12. I did not deliver `docs/openapi.json`, `docs/evaluation.md` or `docs/incidents.md`.
13. `0020` replaces five single-column foreign keys by composite ones and adds `unique (id, user_id)` on `jobs`. Dropping the old constraint is the only drop; no column is renamed, dropped or retyped. A job with a null `user_id` cannot be linked to a course.

**UNVERIFIED** (commands in `docs/RUNBOOK.md` section 9)
1. Nothing in this delivery was executed: no PostgreSQL, no Supabase CLI, no GitHub runner. Run the README commands and the first CI run.
2. `signing_keys_path`: unset on purpose (needs a file holding a JSON array of JWKs; CLI issue reports local failures). The local asymmetric default is from a CLI source note.
3. `[db] major_version = 17`, `[db.seed]`, `password_requirements` value: written from memory of the CLI template.
4. `9000_tests.sql` against a real `auth.users`; `seed.sql` identity columns.
5. Session-pooler requirement for `SUPABASE_DB_URL_PROD`; hosted restore with triggers disabled.
6. Action versions; gitleaks licence for organisations.
7. OTP length and expiry (PRD pages not provided). Agent 5's `OtpInput` assumes 6.
8. Whether Agent 2's `Settings` enforces 32 characters on `WORKFLOW_START_SECRET`.
9. `topic_match_jobs` owner select exists only once Agent 2's `0010` is in the tree.
Observation (not a baseline defect): `purge_expired` deletes ephemeral rows at their own expiry, so a replaced row keeps its answer keys up to 24 h. A later migration could null `payload` on replacement; I did not change it (task item 3: keep the behaviour).

## Change requests
- **Agent 2:** (a) `0010` must add the owner `select` grant and policy on `topic_match_jobs` (SD8) and the four `topic_evidence` columns. If it recreates `topic_match_jobs`, keep the composite key `(event_id, user_id)` of `0020` (constraint `topic_match_jobs_event_owner_fkey`). (b) Document in `.env.example` the two new settings `WORKFLOW_START_SECRET` and `WEB_INTERNAL_URL`.
- **Agent 3:** `assessment_attempts.responses` is owner-readable: store chosen options and verdicts, never the correct option.
- **Agent 5:** `OtpInput` length 6; `supabase/templates/confirm.html` and `recovery.html` must exist before `supabase start` (referenced by `config.toml`); `npm run gen:api` must read `docs/openapi.json`; scripts `typecheck`, `lint`, `test`, `build`, `gen:api` must exist (CI calls them).
- **Contract owners:** no path is owned for `uv.lock` or a test-runner script; the human creates `uv.lock` and `package-lock.json` (SD10). Architecture §15.10 describes a 15-minute health workflow that no agent owns; RUNBOOK section 10 gives the external-monitor alternative.
- **Documents:** Architecture §8.2 calls `topic_evidence` server-only; TD Appendix C (tested) makes it owner-readable and SD8 confirms it. Architecture §15.10 says `/api/health` counts as database activity; TD §5.6 says it runs no query.

## Needs from other agents
Agent 2's `0010` (above); Agent 5's templates and npm scripts; the given `docs/openapi.json` and `web/lib/api-types.ts`; every agent's SQL tests in `supabase/tests/00NN_*_tests.sql` must be self-contained (begin … rollback) so CI can run them in file-name order before `9000`.

## New configuration
No new variable is introduced by Agent 1. Listed per project in the RUNBOOK: `WEB_INTERNAL_URL`, `WORKFLOW_START_SECRET` (SD9). New GitHub secret use: `SUPABASE_DB_URL_PROD` (backup and keep-alive), `BACKUP_ENCRYPTION_KEY`, optional `GITLEAKS_LICENSE`.

## Manual steps
1. Create `api/uv.lock` (`uv lock`) and `web/package-lock.json` (`npm install`) and commit them.
2. Run the README commands once; paste the result of `9000_tests.sql` and `0020_tenant_integrity_tests.sql` into the pull request.
3. Add GitHub secrets (RUNBOOK 3.3); run `backup.yml` and `keepalive.yml` once manually.
4. Hosted Supabase: apply the dashboard settings of RUNBOOK 4; read the hosted PostgreSQL major version and align `config.toml` and `backup.yml`.
5. Restore drill before the demonstration (RUNBOOK 7).
6. Register `/api/health` with an external uptime monitor (optional).
7. Enable Dependabot for GitHub Actions.
