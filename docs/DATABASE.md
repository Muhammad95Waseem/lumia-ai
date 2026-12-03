# Database reference

The schema is `supabase/migrations/0001_schema.sql` (tables), `0002_functions.sql` (functions) and `0003_security.sql` (RLS and grants), applied in that order, then the forward fix `0020_tenant_integrity.sql`, then the other agents' migrations (RUNBOOK section 5). This page is derived from those files and from contract section 6; where this page and the SQL differ, the SQL wins.

**Rules that hold for every table**
- RLS is enabled on all tables in `public` (a loop in 0003). `anon` has no privilege on anything.
- `authenticated` (a user token or the publishable key) has `select` only, on the owner-readable tables below, through the policy `<table>_owner_select`: `user_id = (select auth.uid())`. No table has an insert, update or delete policy, so the browser cannot write.
- Server-only tables have no grant and no policy: the browser reads nothing from them.
- Every write goes through FastAPI with the secret key (role `service_role`), which passes the verified `user_id`. A multi-step write is one SQL function called with `db.rpc(...)`; every function is `security definer`, has a fixed `search_path`, and only `service_role` can execute it.
- A child row of a user-owned parent uses a composite key `(parent_id, user_id)`, so it cannot belong to another user. `0020` closes the five places where 0001 used a single-column key instead.

## 1. What the browser may select (25 tables)

`profiles`, `learning_profiles`, `chat_sessions`, `chat_messages`, `chat_generations`, `chat_resources`, `courses`, `course_modules`, `course_activities`, `reading_contents`, `coding_task_defs`, `quiz_questions`, `course_progress`, `activity_completions`, `activity_drafts`, `assessment_attempts`, `learning_events`, `daily_activity`, `concept_states`, `radar_snapshots`, `tutor_insights`, `subjects`, `subject_topics`, `topic_evidence`, `reminders`.

`topic_match_jobs` is **server-only in the baseline**. The "Updating" state of a topic (journey 10) reads it, so Agent 2's `0010` migration is to add the owner `select` policy and grant. Until that file exists this is `UNVERIFIED`: after assembly run `\dp public.topic_match_jobs` and expect `authenticated=r/…`.

Never browser-readable: `ephemeral_sessions`, `jobs`, `topic_match_jobs` (baseline), `coding_task_secrets`, `quiz_question_keys`, `usage_quotas`, `job_slots`, `sandbox_leases`, `audit_log`.

Columns the owner can read that deserve care:
- `coding_task_defs.visible_tests` holds the expected output of the three visible tests. That is by design (PRD SBX-4).
- `assessment_attempts.responses` (course quizzes) is readable by the owner. Agent 3 must store the chosen option and the verdict only, never the correct option, or a retry becomes an answer key.
- `learning_events.payload` and `topic_evidence.basis` are readable: they must hold no answer key, hidden test or reference solution.

## 2. Table by table

Writer = the agent whose code inserts or updates the rows (contract section 6). "Server" = through FastAPI or a SQL function only. Rows marked † are not named in contract section 6; the writer is the owner of the module that calls the function.

| Table | Group | Writer | RLS policy for `authenticated` | Notes |
|---|---|---|---|---|
| `profiles` | Identity | 2 (row created by trigger `handle_new_user`) | owner select | Name, time zone, terms version |
| `learning_profiles` | Identity | 2 (row created by the trigger) | owner select | Derived aggregates; reset by `POST /v1/profile/learning/reset` |
| `chat_sessions` | Chat | 3 | owner select | Holds `summary`, `summary_through_seq`, `last_seq` |
| `chat_messages` | Chat | 3 via `append_chat_message` | owner select | Server `seq`; unique `(session_id, client_message_id, role)` |
| `chat_generations` | Chat | 3 | owner select | One per user message; 0020 makes both message keys owner-scoped |
| `chat_resources` | Chat | 3 | owner select | Result-card references only, no quiz or task content |
| `ephemeral_sessions` | Standalone | 4 | **none (server only)** | Payload holds answer keys and hidden tests; one active row per user and kind |
| `jobs` | Operations | 2 (`jobs.py`; 3 creates course and insight jobs through it) | **none** | 0020 adds `unique (id, user_id)` |
| `courses` | Courses | 3 | owner select | `job_id` is owner-scoped after 0020 |
| `course_modules` | Courses | 3 | owner select | |
| `course_activities` | Courses | 3 | owner select | `config` holds thresholds, never keys |
| `reading_contents` | Courses | 3 | owner select | |
| `coding_task_defs` | Courses | 3 | owner select | Visible tests only |
| `coding_task_secrets` | Course secrets | 3 | **none** | Hidden tests, reference solution |
| `quiz_questions` | Courses | 3 | owner select | Question and options, no key |
| `quiz_question_keys` | Course secrets | 3 | **none** | Correct option, explanation |
| `assessment_attempts` | Courses and standalone | 3 (`source='course'`), 4 (`source='standalone'`, and course coding submits) | owner select | Unique `(user_id, idempotency_key)` |
| `course_progress` | Courses | 3 via `open_course_activity`, `complete_course_activity` | owner select | Percentage is derived, never hand-edited |
| `activity_completions` | Courses | 3 via `complete_course_activity` | owner select | One per user and activity; `attempt_id` owner-scoped after 0020 |
| `activity_drafts` | Courses | 3 (`PUT …/draft`, coding activities only, SD6) | owner select | At most 100,000 characters |
| `learning_events` | Evidence | 2 (`events.py` → `record_learning_event`) † | owner select | Immutable; unique `(user_id, idempotency_key)` |
| `daily_activity` | Evidence | 2 via `record_learning_event` † | owner select | `level` is a generated column |
| `concept_states` | Evidence | 3 (`recompute_radar`) | owner select | |
| `radar_snapshots` | Evidence | 3 | owner select | |
| `tutor_insights` | Evidence | 3 | owner select | One per user and day |
| `subjects` | Dashboard | 2 | owner select | Unique name per user, case-insensitive |
| `subject_topics` | Dashboard | 2 (status written by the topic-matching step) | owner select | |
| `topic_evidence` | Dashboard | 2 | owner select (stays owner-readable, SD8) | Agent 2's migration adds `level`, `assessment_pct`, `title`, `occurred_at` |
| `topic_match_jobs` | Operations | 2 (rows created by `record_learning_event`) | **none in the baseline**; owner select added by Agent 2's `0010` | `event_id` owner-scoped after 0020 |
| `reminders` | Dashboard | 2 | owner select | `subject_id` set null when the subject is deleted |
| `usage_quotas` | Operations | 2 (`limits.py`); 4 charges the sandbox month guard (SD4) | **none** | See section 3 |
| `job_slots` | Operations | 2 (`slots.py` → `acquire_slot`, `release_slot`) † | **none** | Slots expire in minutes |
| `sandbox_leases` | Operations | 4 (`sandbox.py`) † | **none** | One live sandbox per user, 180 s |
| `audit_log` | Operations | 2 (and `purge_user_data`) | **none** | No personal data; hashed subject |

## 3. `usage_quotas` keys

Primary key `(owner, window_key, activity)`; `used` is the count.

| Part | Values |
|---|---|
| `owner` | A user id as text, or `global` |
| `window_key` | `d:YYYY-MM-DD` (UTC day), `w:YYYY-Www` (ISO week), `m:YYYY-MM-DDTHH:MM` (minute), `p:YYYY-MM-DD` (Pacific day, the global Gemini counter), `mo:YYYY-MM` (month, the sandbox month guard, SD4) |
| `activity` | `chat`, `quiz_gen`, `quiz_attempt`, `task_gen`, `run`, `submit`, `course_gen`, `insights`, `gemini` (backstop); for `owner='global'` and `mo:` windows: `sandbox_creations`, `sandbox_cpu_s`, `sandbox_gb_s` |

`consume_quotas` charges all counters or none and returns `<activity>:<window>` of the first full one. Agent 4 charges the three sandbox counters before creating a lease and refuses at 80% of the ceilings (4,000 creations, 14,400 CPU-seconds, 336 GB-hours; `sandbox_gb_s` is in GB-seconds, so 336 GB-hours = 1,209,600). Agent 2's daily cron only reads them. `purge_expired` deletes counter rows not updated for 60 days.

## 4. Functions (all `service_role` only)

| Function | Purpose |
|---|---|
| `handle_new_user()` | Trigger on `auth.users`: creates `profiles` and `learning_profiles` |
| `consume_quota`, `consume_quotas`, `refund_quota` | Atomic allowance counting and refund |
| `acquire_slot`, `release_slot` | Concurrency slots; `busy` or `owner_busy` when refused |
| `append_chat_message`, `set_chat_summary` | Idempotent chat insert; forward-only summary |
| `record_learning_event` | One immutable event per idempotency key, daily points, queues topic matching |
| `create_subject_with_topics` | Subject and topics in one transaction |
| `open_course_activity`, `complete_course_activity` | Course gating and progress |
| `purge_expired` | Daily cleanup. It deletes every expired `ephemeral_sessions` row, active or replaced, because each holds answer keys. A replaced row therefore keeps its keys until its own 24 h expiry; to shorten that, a later migration can null the payload on replacement (not a defect of the baseline, recorded in the notes) |
| `purge_user_data` | Account deletion data step |
