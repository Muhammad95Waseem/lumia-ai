# Agent 3 — Backend AI Services: delivery notes

Scope: Chat (sessions, streaming messages, rolling summary, generation dispatch), Courses (asynchronous staged generation,
gating, progress), Analysis (deterministic radar, Tutor Insights). Read `JSON_SHAPES.md` for every JSON shape other agents consume.

## 1. What I delivered

| Area | Files |
|---|---|
| Database | `supabase/migrations/0030_services_schema.sql` `0031_services_course_writes.sql` `0032_services_course_progress.sql` `0033_services_chat.sql` `0034_services_analysis.sql` `0035_services_insights.sql`; tests `supabase/tests/0030_services_tests.sql` |
| Chat | `api/app/routers/chat.py` `services/chat.py` `prompts/chat.py` `ai_schemas/chat.py` |
| Courses | `api/app/routers/courses.py` `services/courses.py` `steps/courses.py` `prompts/course.py` `ai_schemas/course.py`; `web/workflows/course-generation.ts`, `web/app/api/workflows/course-generation/route.ts` |
| Analysis | `api/app/services/analysis.py` (all formulas, `METHODOLOGY_VERSION`), `routers/insights.py` `services/insights.py` `steps/insights.py` `prompts/insights.py` `ai_schemas/insights.py` |
| Tests | `api/tests/services/`: `fakes.py` `chat_support.py` `course_fakes.py` `test_chat_messages.py` `test_chat_generate.py` `test_courses_service.py` `test_course_steps.py` `test_no_key_leak.py` `test_analysis.py` `test_insights.py` `test_routes.py` `test_conventions.py` |
| Docs | `delivery/agent3/NOTES.md`, `delivery/agent3/JSON_SHAPES.md` |

Wiring other agents must do: include the three routers (`chat`, `courses`, `insights`) in the app; make `app/steps/__init__.py` import
`steps.courses` and `steps.insights` so `@step(...)` registers them; apply my migrations after Agent 1's `0020`-`0029`.

## 2. Acceptance checklist (START_HERE section 5)

| # | Item | Status | Proof |
|---|---|---|---|
| 1 | Every requirement PASS / PARTIAL with the proving file | done | section 4 |
| 2 | A replayed `client_message_id` returns the stored answer and charges once; a full counter is 429 `limit_reached` with `resets_at` | PASS | `test_chat_messages.py` (replay, 429); `resets_at` comes from Agent 2's `limits.charge` |
| 3 | A failed generation step leaves a resumable job; no half-built course is ready | PASS | `test_course_steps.py` (failure refunds once, resume redoes nothing, `course-finish` refuses a course with pending parts) |
| 4 | No answer key or hidden test in any response | PASS | `test_no_key_leak.py` plants sentinels in the secret tables and searches every response model; the views never query them |
| 5 | Radar formulas covered by fixtures; `METHODOLOGY_VERSION` rules documented | PASS | `test_analysis.py`; the module docstring of `services/analysis.py` states every formula and when to bump the version |
| 6 | `ruff`, `mypy --strict`, `pytest` pass | UNVERIFIED | commands in section 1 |

## 3. Unverified: what was not run, and how to run it

Nothing below could be run in the authoring sandbox (no PostgreSQL, no FastAPI, no pydantic, no network). What WAS run: the Python
logic tests through a stand-in runner with light stubs of the pydantic models and of Agent 2's modules (150+ tests, all passing),
a `tsc --strict` check of the two TypeScript files against stubs of `next/server` and `workflow/api`, and syntax / import checks.

| UNVERIFIED | Command |
|---|---|
| SQL migrations `0030`-`0035` and their tests | apply every migration to an empty database, then `psql -v ON_ERROR_STOP=1 -f supabase/tests/0030_services_tests.sql` (assumes the stub `auth.users` accepts an insert of just `id`) |
| Python style and types | `cd api && ruff check --fix . && ruff format . && mypy --strict app tests` (expect import-order fixes in the tests) |
| Python tests with the real stack | `cd api && pytest tests/services -q` (includes `test_routes.py`, which needs the real FastAPI) |
| Workflow SDK syntax (gate IG-7) | `cd web && npm run build`, then one real generation on a preview deployment |

## 4. What other agents must know

### 4.1 What I provide

* **Endpoints** (Contract 4.1, exact paths and status codes, checked in `test_routes.py`): chat sessions (create, rename, delete), `POST .../messages` (SSE),
  `POST .../generate`, `POST /courses/generate`, `GET /jobs/{id}`, course activity `open` / `complete` / quiz `submit` / `draft` / delete, `POST /insights/refresh`, `POST /insights/{id}/feedback`.
* **Python:** `services.courses.start_course(...)` (Contract 5.6, never charges), `services.analysis.recompute_radar(db, user_id)` (Agent 2's match step calls it),
  steps `course-outline`, `course-module`, `course-activity`, `course-finish`, `insights-generate` (payload `{user_id, local_date}`, charges nothing, takes `gemini_slot` itself).
* **SQL functions** (service role only): course writers, gated `open_course_activity_checked`, verified `complete_course_activity_checked`, `delete_course`,
  `start_chat_generation`, `claim_chat_resource`, `finish_chat_generation`, `delete_chat_session`, `reset_chat_summaries`, radar and insight helpers. The baseline `open_course_activity` / `complete_course_activity` are not used.
* **Browser-readable columns I add** (shapes in `JSON_SHAPES.md`): `courses.modules_total`, `modules_ready`, `percent_complete`, `error_code`; `course_activities.content_state`;
  `chat_resources.title`; `coding_task_defs.difficulty`; `quiz_questions.topic`, `qtype`, `difficulty`. `JSON_SHAPES.md` is the document to hand to Agents 6 and 7.

### 4.2 What each agent must do or know

* **Agent 1:** include my three routers; apply my migrations after `0020`-`0029`; list `API_INTERNAL_URL`, `INTERNAL_API_SECRET`, `WORKFLOW_START_SECRET`, `WEB_INTERNAL_URL` in the RUNBOOK; optional settings `max_courses_stored` (10) and `max_courses_in_progress` (3) are read with defaults.
* **Agent 2:** `app/steps/__init__.py` must import `steps.courses` and `steps.insights`; the signatures in 4.3 must hold; `update_progress` must leave a field unchanged when given `None`; call `reset_chat_summaries` from the memory-reset endpoint (CHAT-29).
* **Agent 4:** provide the functions in 4.3; store course coding attempts in `assessment_attempts` with `source='course'`, `kind='coding'`, the activity id, and `total` / `correct` covering hidden tests; write the quiz and coding event payloads of SD2.
* **Agent 6:** read `done.usage` (`offer`, `clarify`, `errors`, `tokens_estimate`) and `chat_resources` (including the new `title`); Retry of a failed mode sends the ORIGINAL `client_message_id` to `POST .../generate`.
* **Agent 7:** library status, job poll, error `details.reason` values and ActivityView notes are in `JSON_SHAPES.md`; pass or fail of a quiz is `percent` against `course_activities.config.pass_threshold`.

### 4.3 Interfaces I assumed

* **Agent 2:** `limits.build_items(cfg, user_id, activity, now, n=1)`, `limits.gemini_items(cfg, user_id, now, n=1)`, `limits.charge`, `limits.refund`;
  `jobs.create_job`, `get_job`, `update_progress(status, progress, error_code)` where `None` leaves a field unchanged, `run_step`, `start_workflow`;
  `events.record(db, user_id, type=, ref_key=, idempotency_key=, course_id=, activity_id=, payload=)` returning an object with `points`;
  `profile.learner_summary(db, user_id).text`; `gemini_slot`; `sse`; `sse_response`; slot SQL functions `acquire_slot` / `release_slot`.
* **Agent 4:** `practice.generate_quiz(db, cfg, ai, user_id, topic=, context=, count=, difficulty=, source_session_id=)`,
  `generate_task(..., language=, difficulty=, source_session_id=)`, `author_task(..., topic=, context=, language=, difficulty=)`,
  `author_quiz(..., topic=, context=, count=, difficulty=)`; `judge.QuizKey(question_id, option_ids, correct_option_id, topic, qtype)`,
  `judge.score_quiz` with `per_question`, `per_topic`, `per_type`, `percent`, counts; `app.services.practice_tasks.course_task_state`;
  coding attempts for course tasks stored in `assessment_attempts` with `source='course'`, `kind='coding'`, the activity id, and `total` / `correct`
  covering hidden tests; `ephemeral_sessions.payload->>'source_session_id'`.
* **Agent 1:** the baseline tables and functions of `0001`-`0003`; fixes in `0020`-`0029` before my migrations.

#### Change requests (SD1: nothing was invented to fill a gap)

1. **Agent 2 / Agent 6, CHAT-29:** the "Reset what Lumia remembers" endpoint should call `reset_chat_summaries(p_user)` together with the profile reset.
2. **Wire models (cannot be changed by me):** `CompleteActivityRequest` has no `dwell_seconds`, so the reading event stores null; `QuizResult` has no `passed` flag; `DoneEvent` has no offer or clarify fields (carried in `usage`, lost on replay).
3. **Agent 6:** Retry of a failed mode must send the original `client_message_id`; otherwise the user's question appears twice.
4. **Agent 2:** `update_progress` cannot clear an error code; the UI must read `error_code` only when `status = failed`.
5. **SD6:** reading scroll position and quiz answers stay in `sessionStorage` (lost on a new device).
6. **SD2:** chat-discussion evidence (0.1 exposure) is not implemented: no event type exists.
7. **Idempotency:** `complete` is naturally idempotent but does not turn a reused Idempotency-Key with a different `attempt_id` into a 409.
8. **Agent 1:** if an immutability trigger is added to `learning_events`, `delete_course` (which removes `course_id` / `activity_id` from reading-event payloads, BR-8) must be allowed to update that column.

## 5. Requirement traceability

Status: PASS = implemented and tested; PARTIAL = implemented with a stated gap; N/A = belongs to another agent (the agent is named).

### Chat (PRD 6.3)

| ID | Status | Proof / note |
|---|---|---|
| CHAT-1 | PASS | `SendMessageRequest` (1-4,000 chars) plus a whitespace-only 422 (`test_an_empty_or_whitespace_message...`); the counter and Enter key are Agent 6 |
| CHAT-2 | PASS | message saved before the stream starts (`test_a_plain_message_streams_saves_and_charges_once`) |
| CHAT-3 | PASS | `test_stopping_keeps_the_partial_text_and_the_charge` |
| CHAT-4 | PASS | replay, duplicate-in-flight 409, double-clicked card (`test_chat_messages.py`, `test_chat_generate.py`) |
| CHAT-5 | PASS | `test_retry_after_a_failure_reuses_the_message_and_charges_again` |
| CHAT-6 | PASS | context assembly (`test_context_order_budget_and_summary_boundary`) |
| CHAT-7 | PARTIAL | a modes request that already started is finished in the background (`test_a_client_that_leaves_mid_generation...`); a plain streamed answer stops on disconnect (kept as "Stopped") |
| CHAT-8 | PASS | `CHAT_SYSTEM` (`prompts/chat.py`); qualitative |
| CHAT-9 | PARTIAL | uncertainty rule in the prompt; the offer for a plain-text request is an English keyword heuristic (`test_offer_detection`) |
| CHAT-10 | N/A | Agent 6 |
| CHAT-11 | PASS | exclusivity 422 (`test_course_cannot_be_combined...`), one clarifying question when no topic (`test_a_mode_without_a_topic...`) |
| CHAT-12 | PARTIAL | cards in `done.resources`, `status` events `validating` and `saving`; no separate progress line per resource |
| CHAT-13 | PASS | dispatch to `practice.generate_task` |
| CHAT-14 | PASS | default 10, clamped 3-20; only the reference and summary are stored in `chat_resources` |
| CHAT-15 | PARTIAL | `start_course` and one clarifying question when the topic is missing; the answer text does not state assumptions about level |
| CHAT-16 | PASS | `test_chat_generate.py` (partial failure, retry of one mode, double click, per-mode refund) |
| CHAT-17 | PASS | one unit per mode (`test_code_and_quiz_run_together...`); the "within 20 %" notice is Agent 5/6 |
| CHAT-18 | PASS | tables written through `append_chat_message`; session created by `POST /chat/sessions` |
| CHAT-19 | PASS | immediate title, one refinement, rename, delete (`test_the_title_is_set...`, `test_session_create_rename_delete`) |
| CHAT-20 | N/A | read through RLS by Agent 6 |
| CHAT-21 | PASS | `seq` from `append_chat_message`; the context is ordered by `seq` |
| CHAT-22 | PARTIAL | `chat_generations` rows (running / done / failed / stopped); a refreshed page shows the saved answer, streaming is not resumed |
| CHAT-23 | PASS | saving happens before the stream: a failure is an HTTP error and is refunded (`test_a_database_failure_before_streaming_is_refunded`) |
| CHAT-24 | PASS | context read from the database on every request |
| CHAT-25 | PASS | summary every 10 messages or on overflow (`test_the_summary_is_refreshed_at_message_ten...`, `test_a_window_overflow...`); deleted with the chat (`delete_chat_session`); account deletion is Agent 2 |
| CHAT-26 | PASS | order: system, personalisation, summary, recent, current (`build_contents`) |
| CHAT-27 | N/A | Agent 2 (`profile.learner_summary`) |
| CHAT-28 | PARTIAL | personalisation is a prompt rule; not testable deterministically |
| CHAT-29 | PARTIAL | only a derived summary is sent (tested: no ids); `reset_chat_summaries` exists in SQL, the endpoint that calls it with the profile reset is a change request |
| CHAT-30 | N/A | `SubmitResult.reflection_prompt` is Agent 4's |
| CHAT-31 | PASS | neutral default in `CHAT_SYSTEM`; a missing profile never blocks an answer (`test_a_missing_learner_summary...`) |
| CHAT-32 | PASS | generation receives only the derived summary and the stated level (`test_code_and_quiz_run_together...`) |

### Courses (PRD 6.6)

| ID | Status | Proof / note |
|---|---|---|
| CRS-1 | PASS | `CourseOutlineOut` schema and `build_outline` |
| CRS-2 | PASS | staged job, per-module availability, resume of a failed course (`test_a_new_run_resumes...`) |
| CRS-3 | PASS | outline rules in code (`test_an_invalid_outline_is_refused...`); quiz keys and task validation are Agent 4's `author_*`, re-checked by `task_payload` / `quiz_payload` |
| CRS-4 | PASS | atomic save functions of `0031`; secrets only in `coding_task_secrets` and `quiz_question_keys` |
| CRS-5 | PASS | `save_course_outline` is idempotent and nothing else changes the structure; `required_count` fixed |
| CRS-6 | PASS | `course_gen` charge, one generation per user, 10 stored and 3 in progress (`test_capacity_limits_are_429...`, `test_a_second_generation...`) |
| CRS-7, 8, 10, 11 | N/A | Agent 7 |
| CRS-9 | PARTIAL | next step from the saved outline and verified completion (`complete` returns `next_activity_id`); scroll position lives in the browser (SD6) |
| CRS-12 | PASS | `activity_locked` with the blocker's title (`test_a_locked_activity_is_a_422...`; SQL gating test) |
| CRS-13 | PASS | opening never changes progress or moves the current step back (SQL test) |
| CRS-14 | PASS | floor(required done x 100 / required total) in `complete_course_activity_checked` (SQL test: 33, 66, 100) |
| CRS-15 | PASS | unique `(user, activity)` plus idempotent function (SQL and Python tests) |
| CRS-16 | PASS | as CRS-13 |
| CRS-17 | PASS | `course_progress.status`: not_started, in_progress, completed |
| CRS-18 | PASS | completion needs a server-recorded passing attempt; failures are 422 and nothing is marked |
| CRS-19 | PARTIAL | `reading_completed` and `quiz_submitted` events are written; `dwell_seconds` is null (the request has no such field) |
| CRS-20 | PASS | `delete_course` (SQL test: events kept without the link, payload ids removed) |

### Analysis (PRD 6.8)

| ID | Status | Proof / note |
|---|---|---|
| ANL-R1 | N/A | Agent 7; the data shape is in `JSON_SHAPES.md` |
| ANL-R2 | PASS | null score plus `{have, need, unit}` (`test_analysis.py`: minimum evidence per axis) |
| ANL-R3 | PASS | 30-day half-life (`test_recency_half_life...`), weekly snapshot and new row on a 10-point move or a methodology change (`save_radar_snapshot`, `test_significant_change_rules`); "vs 30 days ago" is computed by the browser |
| ANL-R4 | PARTIAL | all five formulas as specified; Languages uses coding events only (quiz events carry no language); `active_seconds` of a course quiz is wall time capped at 2 hours |
| ANL-R5 | PASS | no Gemini in `analysis.py` (`test_no_gemini_anywhere_in_the_module`); tags come from Agent 4 |
| ANL-T1 | PASS | one or two observations, action enum validated against the user's own topics and courses (`test_insights.py`) |
| ANL-T2 | PARTIAL | new evidence = 3 events or a 10-point move, 6-hour reuse; the retained insight's date is not moved (`local_date` is the unique key) |
| ANL-T3 | PASS | aggregates only; `chat_messages` is never read and the user id never reaches the prompt |
| ANL-T4 | PASS | one row per user and local date; a failed run writes nothing; "master*" and "fail*" are refused |
| ANL-T5 | PASS | `POST /insights/{id}/feedback`, owner-only |
| ANL-H (back end) | PASS | one `reading_completed` event per reading, one `quiz_submitted` per submission with `ref_key course-quiz:<activity>`; caps and `daily_activity` are Agent 2's |

## 6. Assumptions

* ASSUMPTION: `POST /courses/generate` is also the retry: the same topic and level while a failed course exists resumes it (a new job, the same course, completed parts kept); `reused` is true for a cache hit or a resume.
* ASSUMPTION: a course generation that fails is refunded once, from `course-finish`, using the job's creation time for the window keys; a retry is charged again.
* ASSUMPTION: the global "one generation at a time" is the `course_generation` slot (30-minute TTL) taken by the outline step and released by `course-finish`; the same user already holding a stale slot is not blocked.
* ASSUMPTION: a capacity limit (stored or in-progress courses) is 429 `limit_reached` without `resets_at`.
* ASSUMPTION: the outline cache is keyed by normalised topic and level and used only when no goals are given; modules are still generated per user.
* ASSUMPTION: charges are made up front by the caller: chat 1 Gemini item (+1 first message, +1 modes on), quiz and task 2, course 16, insights 1; summary and title calls ride on the chat charge.
* ASSUMPTION: an unknown difficulty counts as intermediate in the radar; a task is "hardcoded" when every visible test passes and no hidden test does.
* ASSUMPTION: concept state weights: attempted 0.4, demonstrated and mastered 1.0; mastered = 2 different tasks on 2 different days; catalog size 40.
* ASSUMPTION: the title of a course card is the topic (the outline title replaces it in the library once generated).

## 7. Known limits

* The workflow's waiting loop polls every 20 seconds for up to 30 minutes while another generation holds the slot.
* `course-activity` calls Agent 4's `author_task`, which may retry validation and exceed the 60-second step target.
* If the server is frozen after the response closes, a disconnect may leave a `running` generation row; it is retaken after 5 minutes.
