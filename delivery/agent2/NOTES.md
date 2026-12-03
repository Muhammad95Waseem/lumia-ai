# Agent 2 — Backend Core: delivery notes

## 1. What is delivered (manifest)

| Area | Files |
|---|---|
| Foundation | `api/pyproject.toml`, `api/.python-version`, `api/vercel.json`, `api/.env.example` |
| Core modules | `api/app/{config,errors,auth,limits,gemini,deps,sse,slots,events,jobs,main}.py`, `api/app/services/profile.py` |
| Routers | `api/app/routers/{account,dashboard,internal}.py` |
| Background work | `api/app/steps/{__init__,topic_match,maintenance}.py`, `api/app/prompts/topic_match.py`, `api/app/ai_schemas/topic_match.py`, `web/workflows/topic-matching.ts`, `web/app/api/workflows/topic-matching/route.ts` |
| Database | `supabase/migrations/0010_core_topic_evidence.sql`, `0011_core_topic_functions.sql`, `supabase/tests/0010_core_tests.sql` |
| Tests | `api/tests/conftest.py`, `api/tests/core/**` (16 files, 210 tests) |

Given files were used to build and test but are **not** re-delivered. No signature of Contract §5.1–5.3 or §5.7 was changed.

## 2. Acceptance checklist (START_HERE §4)

| # | Item | Result | Proof |
|---|---|---|---|
| 1 | `ruff`, `mypy --strict`, `pytest`; coverage ≥ 80% on `limits, events, jobs, auth, errors` | **PASS** | `ruff check` and `ruff format --check`: clean on all my files. `mypy app` (the CI command, TD 13.4): 35 files, no issues. `pytest tests/core`: **210 passed**. Coverage: limits 100%, events 100%, jobs 100%, auth 98%, errors 93%. |
| 2 | App starts with only my routers; `/api/health` makes no database call | **PASS** | `test_main.py::test_app_starts_with_only_the_routers_that_exist`, `::test_health_answers_without_a_database` (database replaced by an object that fails on any access). Also run as a real process with uvicorn: health 200, protected route 401, cron 401, `/docs` 404. A missing variable stops the process with exit code 1 before it serves, naming only the field (secret values are not printed). |
| 3 | Every signature of Contract §5.1–5.3, §5.7 exists as written | **PASS** | `test_main.py::test_contract_5_1`, `_5_2`, `_5_3`, `_5_7` import each name and compare parameter names, kinds and types. |
| 4 | Another user's subject, topic or reminder returns 404 | **PASS** | `test_dashboard.py::test_cross_user_access_is_404_everywhere` (7 routes), `::test_a_reminder_cannot_point_at_another_users_subject`, `::test_every_query_is_scoped_to_the_caller`. |
| 5 | Cron and step routes reject a missing or wrong secret | **PASS** | `test_internal.py` (missing, wrong, short, other route's secret, body not parsed before the secret is checked, constant-time compare with non-ASCII input). Both routes are absent from `app.openapi()`. |
| 6 | Requirements matrix | see §3 | |

SQL: `supabase/tests/0010_core_tests.sql` runs green on **PostgreSQL 16.2** after the baseline (0001–0003) and my 0010–0011. I checked the tests can fail (a deliberately wrong assertion failed). I also called every SQL function I use (`create_subject_with_topics`, `record_learning_event`, `consume_quotas`, `refund_quota`, `acquire_slot`, `purge_expired`, `purge_user_data`) with the exact named parameters my Python sends and confirmed the return shapes.

## 3. Requirements matrix (back-end share only)

"N/A (front end)" means the requirement is rendering or interaction in the browser and has no server part.

| Req | Result | Proving file / note |
|---|---|---|
| DSH-S1, S2, S6 | N/A (front end) | Browser reads through RLS. Progress is derived from topic statuses. |
| DSH-S3 | PASS | `routers/dashboard.py`: trim, 1–100, case-insensitive uniqueness (DB index; SQL test), duplicate topics, DAT-4 limits. `test_dashboard.py`. |
| DSH-S4 | PASS | One call to `create_subject_with_topics`; `test_create_subject_with_topics_is_one_function_call`. |
| DSH-S5 | **PARTIAL** | Rename / add / rename / remove topic and delete subject work; reminders are kept with `subject_id` null (`0010_core_tests.sql`). Removing a topic also deletes **that topic's own evidence rows** (baseline foreign-key cascade); the PRD says "no evidence … is deleted". Unrelated records are untouched. Needs a product decision. |
| DSH-T1 | PASS | `0011_core_topic_functions.sql::recompute_topic_status`; SQL tests cover the caps, the ≥ 1.0 total and the Demonstrated requirement. |
| DSH-T2 | PASS (see A5) | SQL test: three weak assessments downgrade Understood; new Demonstrated evidence restores it. |
| DSH-T3 | PASS | `steps/topic_match.py`: Gemini classifies, ≥ 0.75 enforced server-side even if the model returns lower, no keyword matching, never on a page-load path. Prompt carries topic, subject and activity tags only (test asserts no ids). |
| DSH-T4 | **PARTIAL** | Queue, claim, 3 attempts, dead-letter, backoff (Workflow: 1 min then 10 min; cron re-drive), job rows readable by the owner (0010). **The "alert the operators" is an ERROR log line only** (no alert channel exists in the design). The "Updating" indicator is Agent 7's. |
| DSH-T5 | PASS | Status is a pure SQL function of the evidence rows; `recompute_user_topic_statuses` rebuilds all (SQL test: identical result, idempotent); the cron runs it daily. Evidence has `level`, `weight`, `title`, `occurred_at` for the "Why?" panel. |
| DSH-T6 | PASS | Unique `(topic_id, event_id)`; upsert ignores duplicates; claim is exclusive. Tests: `test_a_retry_cannot_count_an_event_twice`, SQL duplicate insert. |
| DSH-R1, R2, R4 | N/A (front end) | |
| DSH-R3 | PASS | Edit, delete, mark complete: `PATCH`/`DELETE /api/v1/reminders/{id}`. |
| DSH-K1–K5 | N/A (front end) | K4 holds by design: the calendar reads the same `reminders` rows. |
| DSH-M1 | PASS | Server checks: required fields, valid dates, deadline ≥ assigned (also for partial updates), subject owned (404 otherwise), trimmed non-empty title. |
| DSH-M2 | PASS (server part) | One request per save. |
| DSH-M3 | PASS | `subject_id = null` for "Other"; PATCH can clear it. |
| DSH-M4 | PASS | Any field editable; complete toggles only `completed`; deleting a reminder never touches a subject. |
| DSH-M5 | N/A (front end) | |
| UL-1 | PASS | No account limit in code. |
| UL-2 | PASS | `GEMINI_DAILY_CEILING` (500) → 40% per user, 80% global (`limits.gemini_items`); `test_gemini_items_use_the_ceiling`. |
| UL-3 | **PARTIAL** | All eight activities with daily/weekly defaults and per-minute run/submit in `limits.py`; `GET /api/v1/limits` returns all of them. **Enforcement per endpoint belongs to Agents 3 and 4.** "Courses in progress 3 / stored 10" exist as settings only; Agent 3 enforces them. |
| UL-4 | **PARTIAL** | Global AI/day and simultaneous AI calls (3) are implemented (`limits`, `slots`). Course-generation concurrency and sandbox counts are Agents 3/4. The month guard is *read and flagged* by the cron (see C1). |
| UL-5 | PARTIAL | `gemini.py` takes `max_output_tokens`; my step uses 1,024. Other caps are set by their callers. |
| UL-6 | PASS | Constants in `limits.py` (60/300, 5/20, …). See concern C2 for the matching cost. |
| UL-7 | PASS | `test_window_keys`, `test_reset_times` (UTC day, Monday week, Pacific global day). |
| UL-8 | PASS | 429 carries `activity`, `scope`, `resets_at`, and a `Retry-After` header; the global message is "Lumia AI is at capacity right now. Try again later." |
| UL-9 | PASS | Gemini 429 → 503 `ai_busy`, never retried; the matching step refunds on failure (`test_gemini_failure_refunds_closes_the_job_and_raises`). |
| UL-10 | PASS | Atomic `consume_quotas`; `refund`; the cron logs a daily usage summary (`maintenance.usage_summary`). Two concurrent charges: one wins, nothing half-counted (`test_two_concurrent_charges_…`; the atomicity itself is the baseline SQL function). |
| UL-11 | PASS | `LIMIT_*` and settings from the environment; a malformed value stops start-up naming the variable; `test_env_example.py` checks every one is documented. |
| UL-12 | N/A | Supabase Auth email configuration; not a back-end function. |
| NAV-D5 (confirmation email) | **NOT DONE** | Supabase's built-in email cannot send it. |

## 4. ASSUMPTION: decisions I took

- **A1** Stale sign-in on `DELETE /api/v1/account` → 401 `unauthenticated` with `details.reason="reauthentication_required"` (no better `ErrorCode` exists). Fresh = `amr` timestamp, else `iat`, within 300 s.
- **A2** START_HERE says the router writes an `audit_log` row. The baseline `purge_user_data` already writes exactly one (hash of the id, no personal data; proven in `0010_core_tests.sql`), so the router writes none, to avoid a duplicate.
- **A3** After `delete_user` the router checks 12 owner tables for leftover rows and answers 500 if any remain. Any failure → one honest 500 "could not be deleted"; the stage is logged, no personal data.
- **A4** A foreign subject id on a reminder → 404 (never reveals existence). A malformed UUID → 422.
- **A5** DSH-T2 is implemented as: the **average** of the last three `assessment_pct` values is below 50.
- **A6** `coding_first_pass` creates no evidence (the passing `coding_submitted` already does); otherwise it would count twice.
- **A7** `shortcut=true` (hint 4 or solution viewed) keeps the PRD weights and is flagged in the evidence `basis` text only.
- **A8** A quiz with only one question at ≥ 70% counts as Practice (0.2), not Demonstrated.
- **A9** `match-topics` charges the Gemini backstop (user and global), takes `gemini_slot`, and refunds on failure.
- **A10** Cron: `0 3 * * *` UTC, 240 s working budget inside the 300 s limit; insight candidates = users with events in the last 7 days newer than their latest insight (max 1,000 events read).
- **A11** The cron re-drives queued (> 5 min), stuck running (> 10 min) and failed (attempts × 15 min) topic jobs, at most 20 per run.
- **A12** `httpx` (a dependency of supabase) is used directly by `jobs.start_workflow`; I did not add it to the pins.
- **A13** CORS allows `PUT` (Agent 3's draft endpoint). `/docs`, `/redoc` and `/openapi.json` are not served; CI generates the schema with `app.openapi()`.
- **A14** `PATCH /reminders`: `subject_id: null` clears the subject only when the key is present in the body.
- **A15** Soft limits are checked by a count before the write (a race is possible and acceptable at 4–5 accounts).
- **A16** Evidence rows with a null `level` count as Exposure in the status function.
- **A17** One suppression: `# type: ignore[import-not-found,unused-ignore]` on the guarded import of `app.services.analysis` (Agent 3's module may not exist yet).
- **A18** 0010 adds `topic_match_jobs` and `subject_topics` to the `supabase_realtime` publication when it exists.

## 5. UNVERIFIED: not proven here, with the command to run

- **UV1 (IG-2)** Real Supabase tokens: ES256 signing keys, `aud`, `iss`, and an `amr` claim with `timestamp` on access tokens. Run: `curl $SUPABASE_URL/auth/v1/.well-known/jwks.json`, then call `GET /api/v1/limits` with a freshly signed-in token. Tests use a locally generated key.
- **UV2** PostgREST behaviour of supabase-py 2.34.1 that the fakes only emulate: `select(count, head=True)`, `upsert(on_conflict="topic_id,event_id", ignore_duplicates=True)`, `.in_()`, error `code` `23505`. Run the dashboard flow and one `match-topics` call against `supabase start`.
- **UV3** `auth.admin.sign_out(token)` and `delete_user` against a live Auth server, and that the cascade leaves no rows (the router's verification step).
- **UV4 (IG-7)** Workflow SDK: the two TypeScript files pass strict `tsc` against `workflow@5.4.0` types (`FatalError`, `RetryableError`, `getStepMetadata`, `start`), but have not run on Vercel. Run: deploy and `curl -X POST …/api/workflows/topic-matching -H "x-workflow-secret: …"`.
- **UV5 (IG-1)** Python 3.13 on Vercel, `maxDuration` 300 and a daily cron on the Hobby plan.
- **UV6** The SQL ran on PostgreSQL 16.2 with a minimal auth stub, not Agent 1's `stub_supabase.sql`. Run: `psql -f` the baseline, `0010`, `0011`, then `supabase/tests/0010_core_tests.sql`.
- **UV7** Gemini retry options are asserted from the SDK's client object; behaviour against a real 5xx is not exercised.

## 6. Contract concerns (I kept every signature)

- **C1 Month guard.** SD4 says Agent 4 refuses at "80% of the ceilings"; PRD UL-4 gives literal stop values (4 CPU-hours, 336 GB-hours, 4,000 creations). The cron flags at those literal values (`maintenance.GUARD_LIMITS`) and writes only an informational `sandbox_guard` row. If Agent 4 means 80% of something else, the numbers differ.
- **C2 Matching cost vs UL-6.** UL-6 budgets 0.3 request per quiz attempt. My step makes **1 Gemini request per event that has tags and topics** (quiz, coding submission, each reading). A 12-activity course can cost ~12 requests, so matching can use a visible share of the 200/day backstop. It is capped by the backstop (a refused job retries later), but the budget in UL-6 is not met. Options for the product owner: cache tag → topic results (needs a table), or match once per course.
- **C3** `events.record` has no settings parameter, so it calls `get_settings()` to start the Workflow. Hidden dependency, signature unchanged.
- **C4 / SD8 vs Agent 1's tests.** 0010 grants `select` on `topic_match_jobs` to `authenticated`. If Agent 1's `9000_*` tests assert that this table is unreadable, they will fail and must be updated; `docs/DATABASE.md` must list the grant, the policy `topic_match_jobs_owner_select`, and the four new `topic_evidence` columns.
- **C5** START_HERE (router writes the audit row) conflicts with the baseline function that already does; see A2.

## 7. Change requests (nothing invented to fill a gap)

- **CR1** Chat-discussion evidence (0.1 Exposure, once per day) is **not implemented**: no event type exists (SD2). DSH-T is PARTIAL for this.
- **CR2** Operator alerting for dead-lettered jobs needs a channel (for example Sentry); today it is an ERROR log line.
- **CR3** NAV-D5 confirmation email after deletion: NOT DONE.

## 8. What other agents need

- **Agents 3 and 4 (payload):** `match-topics` reads only the SD2 keys (`per_topic`, `topic`, `correct`, `total`, `passed`, `passed_tests`, `total_tests`, `shortcut`, `title`). An item missing a key is skipped silently, so a wrong key means no evidence, not an error.
- **Agent 3:** `insights-generate` must return `{"generated": bool, "insight_id": str | None}`, take its own `gemini_slot`, and charge nothing (SD5). The cron refunds when `generated` is false.
- **Agent 5:** the delete dialog must sign the user in again and send `DELETE /api/v1/account` with the fresh token within 5 minutes. `next.config.ts` needs `withWorkflow` from `workflow/next`. Web server variables: `API_INTERNAL_URL`, `INTERNAL_API_SECRET`, `WORKFLOW_START_SECRET`.
- **Agent 7:** read `topic_match_jobs` through RLS (`queued | running | failed | dead | done`); Realtime is enabled for it and for `subject_topics`.
- **Agent 1:** RUNBOOK per project: `WEB_INTERNAL_URL` and `WORKFLOW_START_SECRET` on `lumia-api`; `INTERNAL_API_SECRET` and `WORKFLOW_START_SECRET` (same values) on `lumia-web`. CI: run `supabase/tests/0010_core_tests.sql` after 0011. No lockfile is shipped (SD10).

## 9. Run

```
cd api && uv lock && uv sync --group dev
ruff check app tests && ruff format --check app tests && mypy app
pytest tests/core --cov=app
```
Other agents copy `tests/conftest.py`: `client` mounts the real app with the database, Gemini and authentication replaced; sign in with `headers_for(USER_A)`.
