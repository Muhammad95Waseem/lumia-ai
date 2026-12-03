# Agent 4 notes: Backend Sandbox and Quiz

Status words: **PASS** = built and proven by the file named. **PARTIAL** = part of it is built, the rest belongs to another
agent, to a change request, or cannot be built with the given files. **UNVERIFIED** = written but not run; the command that
settles it is given. Nothing here is marked PASS on the strength of reading code.

**Where to find what:** what I delivered is section 1; the acceptance checklist is sections 3 and 4; everything unverified is
section 2 (and the full list in `sandbox/README.md`); what other agents must know is sections 5, 8 and 9.

## 1. What was delivered (one zip: `agent4_final.zip`)

| Area | Files |
|---|---|
| Judge, sandbox client | `api/app/judge.py`, `api/app/sandbox.py` |
| Routers | `api/app/routers/sandbox.py` (run, submit, review SSE, hint, solution), `api/app/routers/quiz.py` (quiz/active, task/active, quiz submit) |
| Services | `api/app/services/practice.py` (author_quiz, author_task, generate_quiz, generate_task), `practice_sessions.py`, `practice_tasks.py` (incl. `course_task_state`), `practice_submit.py`, `practice_feedback.py` |
| Gemini | `api/app/prompts/quiz.py`, `task.py`; `api/app/ai_schemas/quiz.py`, `task.py` |
| Database | `supabase/migrations/0040_practice_tables.sql`, `0041_practice_functions.sql`; `supabase/tests/0040_practice_tests.sql` |
| Sandbox build | `sandbox/harness.py`, `build_snapshot.ts`, `selftest.ts`, `vercel.ts`, `publish_snapshot.ts`, `config.ts`, `local_box.ts`, `*.test.ts`, `package.json`, `tsconfig.json`, `README.md`; `.github/workflows/snapshot.yml` |
| Tests | `api/tests/practice/` (15 files) |

**Router registration:** Agent 2's `main.py` must `include_router` both `app.routers.sandbox.router` and `app.routers.quiz.router`.
Paths are full (`/api/v1/...`), the routers have no prefix.

## 2. What is unverified, and what was verified

The machine this was written on had no network, no PostgreSQL, no real pytest, pydantic, FastAPI, ruff, mypy or Vercel SDK.

| Check | Result | Caveat |
|---|---|---|
| Python tests (judge, sandbox client, prompts, schemas, authoring, sessions, tasks, generation, submit, quiz, feedback, routers, secrecy) | **199 passed** | Run with a small stand-in for pydantic, FastAPI and the Agent 2 modules (real `limits.py` code, real given schema files). **Not real pytest or pydantic.** |
| Mutation checks | 13 deliberate faults in the code under test, each caught by 1 to 5 tests | Evidence that the tests discriminate. |
| Harness tests (`test_harness.py`) | **16 passed, 1 skipped** (Java: no `javac`) | Real subprocess runs on Linux. |
| Node tests (`sandbox/`) | **18 passed** | Self-test logic run against the real harness through a local stand-in. |
| `tsc` | clean except the `@vercel/sandbox` import | tsc 6.0.3 locally, 5.9.3 pinned. |
| SQL (`0040_practice_tests.sql`, 68 asserts) | **not run** | No PostgreSQL. Reviewed by hand, argument counts of every call checked against the signatures. |
| `ruff check`, `ruff format --check`, `mypy --strict` | **not run** | `ruff format` will reformat some long test lines; run it once and commit. |

**Everything unverified, in one list** (each is written, not run; the command below or the README settles it):

1. All SQL: migrations `0040`, `0041` and `supabase/tests/0040_practice_tests.sql` (no PostgreSQL available).
2. Real `pytest`, real pydantic and FastAPI, `ruff check`, `ruff format --check`, `mypy --strict` (the tests ran against a stand-in).
3. The Python `vercel` SDK calls in `app/sandbox.py` (gate IG-5) and the Hobby quotas behind the month guard (gate IG-8).
4. The whole snapshot pipeline against the real platform (gate IG-8): `@vercel/sandbox` calls in `sandbox/vercel.ts`, runtime
   `python3.13`, packages `java-21-amazon-corretto-devel` and `gcc-c++`, `numpy==2.3.2` and `pandas==2.3.2` (versions from
   memory), the Vercel REST routes in `publish_snapshot.ts`, and the GitHub action tags (pin to SHAs).
5. The Java path of the harness and the `java_ok` self-test case (no `javac` where this was written).
6. Gemini's handling of the flat output schemas (gate IG-4), including `Literal` fields inside arrays.
7. Real isolation of the sandbox (network deny-all, unprivileged user, lease stop): only the self-test on the platform proves it.

Commands that settle the unverified items:

```
cd api && uv sync && ruff format && ruff check && mypy app && pytest tests/practice
psql -v ON_ERROR_STOP=1 -f supabase/tests/0040_practice_tests.sql      # after every migration
cd sandbox && npm install && npm run typecheck && npm test              # commit the package-lock.json (none shipped, SD10)
# then run the workflow "snapshot" once by hand (see sandbox/README.md, "UNVERIFIED")
```

## 3. Acceptance checklist (START_HERE section 5)

| # | Item | Status | Proof |
|---|---|---|---|
| 1 | SBX, QZ, EPH back-end parts | see section 4 | per row |
| 2 | No response carries a key, hidden test or reference solution (except `SolutionView` after confirmation) | **PASS** | `test_secrecy.py` (model fields, key-independent quiz view, events, errors, prompts, logs) |
| 3 | `author_task` rejects a reference that fails any test and regenerates at most twice | **PASS** | `test_authoring_task.py` (`test_it_gives_up_after_one_attempt_and_two_regenerations`, `test_a_reference_that_fails_a_hidden_test_is_regenerated`) |
| 4 | Submit records attempt and events once per `Idempotency-Key`; Run 10/min and Submit 6/min through `limits.build_items` | **PASS** | `test_submit.py` (`test_a_replay_costs_nothing...`, `test_run_uses_only_the_visible_tests...`, `test_submit_charges_the_submit_allowance...`) |
| 5 | A course task works through the same endpoints | **PASS** | `test_submit.py::test_a_course_task_works_through_the_same_function`, `test_tasks.py`, `test_feedback.py` |
| 6 | `ruff`, `mypy --strict`, `pytest` pass; self-test list complete | **PARTIAL** | Not run (section 2). Self-test list is complete: 12 cases in `sandbox/selftest.ts`, run locally in `sandbox/selftest.test.ts`. |

## 4. Requirement table

### SBX (PRD 6.4)

| ID | Status | Proof or note |
|---|---|---|
| SBX-1 | PASS | `practice.author_task`; `test_authoring_task.py`. No option to ask for a full solution, so the starter is never one (`_static_problem`). |
| SBX-2 | PASS | Reference run on every test; starter compiled in the sandbox (C++, Java) or parsed (Python); at most 2 regenerations. The statement is not machine-checked against the tests beyond the sandbox run. |
| SBX-3 | PASS | 422 `unsupported_language` before any AI call (`test_an_unsupported_language_is_refused_before_any_call`). Offering alternatives is Agent 3's chat text. |
| SBX-4 | PASS | 3 visible, 2 to 5 hidden (`ai_schemas/task.py`); hidden data and error text never sent, generic category text only (approved by you); `test_hidden_test_error_text_never_reaches_the_client`. |
| SBX-5 | PASS | Language fixed; Python imports limited to stdlib, NumPy, pandas (`test_python_may_import_only...`). The image having NumPy and pandas is UNVERIFIED (IG-8). |
| SBX-6 | PASS | `check_source` before charging; `test_run_validates_and_authorises_before_charging`. |
| SBX-7 | PASS | `code_submissions` snapshot, no update path; `test_submit_stores_the_snapshot...`, `test_a_later_edit_does_not_change_the_review...`. SQL UNVERIFIED. |
| SBX-8 | PASS (back end) | Review is its own SSE endpoint on the stored snapshot, Retry never re-runs code (`test_retry_review_does_not_run_the_code_again`). Parallel progress display is UI. |
| SBX-9 | PASS | `test_judge.py` (status mapping, incomplete results), `test_sandbox.py` (platform failure is 503/502, never a verdict). A Python syntax error is `runtime_error`, not `compilation_error`: the harness does not report the language to the judge. |
| SBX-10 | PASS | `test_judge.py` (normalisation, float tolerance, unordered). |
| SBX-11 | PASS (back end) | `RunResult`/`CaseResult` counts, time, trimmed messages; `test_run_shows_failures_of_visible_tests...`. |
| SBX-12 | PASS | `replace_ephemeral_session` clears the old payload, snapshots and state; `test_generate.py`. SQL UNVERIFIED. |
| SBX-13 | **PARTIAL** | Generation replaces the active task at once (Contract 5.5). "Cancel keeps the new task only in the chat card" needs a pending state: change request CR-4. |
| SBX-14 | PASS (back end) | `GET /task/active` is 404 `not_found` when none; the empty state is UI. |
| SBX-15 | PASS | 24 h from last use, expiry marking, purge cascade; `test_sessions.py`. Purge job is Agent 2; cascade SQL UNVERIFIED. |
| SBX-16 | **PARTIAL** | Deny-all, non-persistent, 180 s, per-job directory wiped after every job (`test_the_job_directory_is_wiped_after_every_job`), unprivileged user per the image. Real isolation UNVERIFIED (IG-5). |
| SBX-17 | PASS | Limits in `sandbox.LIMITS` and enforced in `harness.py`; `test_harness.py`; 100 KB cap (`test_input_validation`). |
| SBX-18 | **PARTIAL** | One job per user, 2 system-wide, 30 s queue then `sandbox_busy`, Run/Submit rates (`test_sandbox.py`, `test_submit.py`). Abandoned jobs: slot expiry (90 s), `kill_after` 60 s and the 180 s lease; no explicit cancel on client disconnect. |
| SBX-19 | **PARTIAL** | Build, self-test and workflow written and the self-test logic run locally; **nothing run against the real platform** (IG-8). |
| SBX-20 | **PARTIAL** | No token is stored in `app/sandbox.py` (platform credentials by the SDK, UNVERIFIED, IG-5). The CI job uses `VERCEL_TOKEN`. The job tag carries the first 8 characters of the user id, not a fully opaque id (ASSUMPTION, as in the TD reference). |
| SBX-21 | PASS | `test_feedback.py` (one level at a time, level 4 never the solution, leak check). |
| SBX-22 | PASS (back end) | `confirm: true` always required; marks viewed; later submission carries `solution_viewed` and `shortcut` (`test_a_submission_after_viewing_the_solution...`). The dialog and "after one attempt" offer are UI. |
| SBX-23 | PASS | Aggregate keys only (`test_hint_use_is_recorded_as_aggregate_metadata_only`). |
| SBX-24 | **PARTIAL** | Fixed reflection texts (`reflection_prompt`); CHAT-30 is not in my package. |
| SBX-25 | PASS (back end) | Review and hint prompts use the stored snapshot and submission number. The "Feedback refers to your submission #N" banner is UI. |
| SBX-26 | **PARTIAL** | Stop on error, minimal environment (harness), sanitised output, logs hold only a hash (`test_source_is_only_ever_logged_as_a_hash`). The escape, fork-bomb, flood and network tests are in the snapshot self-test, not yet run on the platform. |
| SBX-27 | PASS | Only inputs are sent (`test_only_inputs_and_source_enter_the_sandbox`); judging in `judge.py`. |
| SBX-28 | **PARTIAL** | Fixed 180 s lease, one user, month guard at 80% with the SD4 counters (`test_sandbox.py`). The Hobby quotas and the platform stopping the lease are UNVERIFIED (IG-8). |

### QZ (PRD 6.5)

| ID | Status | Proof or note |
|---|---|---|
| QZ-1 | PASS (my part) | 3 to 50 enforced (`test_count_is_bounded...`). Inferring the parameters from the prompt is Agent 3. |
| QZ-2 | PASS | `learner_summary` in the prompt; topic, type and difficulty tags per question. |
| QZ-3 | PASS | Schema, 4 distinct options, independent verification that never sees the key, regenerate at most twice (`test_authoring_quiz.py`, `test_ai_schemas.py`). Real Gemini behaviour UNVERIFIED (IG-4). |
| QZ-4 | PASS | `test_secrecy.py`. |
| QZ-5 | n/a | UI. |
| QZ-6 | **PARTIAL** | Selections persist only in the browser (SD6, CR-1). |
| QZ-7 | n/a | Course quiz re-open is Agent 3 (SD7). |
| QZ-8 | n/a | UI. |
| QZ-9 | PASS | Idempotent and final; `test_quiz_submit.py`. SQL UNVERIFIED. |
| QZ-10 | PASS | `score_quiz`; unknown ids and empty answers rejected before charging. |
| QZ-11 | **PARTIAL** | Start and submit times recorded; idle gaps cannot be seen without interaction timestamps. `active_seconds` is elapsed time capped at 2 minutes per question. |
| QZ-12 | **PARTIAL** | Per-question explanation released after submission. A "misconception note per incorrect option" has no field in the given models (CR-3). |
| QZ-13 | n/a | Frontend. |
| QZ-14 | **PARTIAL** | Ephemeral session and replacement are built; the confirmation before replacing is UI, and see SBX-13. |
| QZ-15 | PASS | `assessment_attempts` aggregates only; per-answer data lives only in the session payload until purge. Course quiz responses are Agent 3. |
| QZ-16 | **PARTIAL** | `GET /quiz/active` restores the quiz; selections are local only (CR-1). |
| QZ-17 | **PARTIAL** | As QZ-16; the progress indicator is UI. |

### EPH (PRD 3.5)

| ID | Status | Proof or note |
|---|---|---|
| EPH-1 | PASS | `test_sessions.py`, `test_tasks.py`, `test_secrecy.py` (foreign id is a plain 404, no reason). |
| EPH-2 | PASS | Unique index (baseline) plus `replace_ephemeral_session`. SQL UNVERIFIED. |
| EPH-3 | **PARTIAL** | Atomic replacement and clearing PASS (SQL UNVERIFIED); "only after the replace rules are satisfied" is CR-4. |
| EPH-4 | PASS | `touch`, `_expire`, purge cascade; `test_sessions.py`. |
| EPH-5 | **PARTIAL** | The server says `replaced` or `expired` in `details.reason` and bumps `version` on quiz submit. The live update and the read-only tab are Agent 6. |
| EPH-6 | PASS | `test_submit.py`, `test_quiz_submit.py`. |
| EPH-7 | PASS | `test_secrecy.py`. |

## 5. Contract conflicts recorded

1. **Quiz length:** PRD UL-3 says 3 to 20, the given models and QZ-1 say 3 to 50. I used 3 to 50 (your decision).
2. **`recompute_radar`:** Contract 5.5 lists it under `practice.py`; Contract 5.6 and Agent 2's guarded import put it in Agent 3's `analysis.py`. It is not in my START_HERE, so I did not build it.
3. **Course attempt rows:** Contract 6 says Agent 3 writes course rows of `assessment_attempts`; Contract 5.5 says my submit does. I followed 5.5: `record_code_submission` writes `source='course'` with the activity.
4. **Snapshot order:** TD 8.6 takes the snapshot after the self-test; I take it first and test the snapshot as the API will use it (deny-all). Reason in `sandbox/README.md`.
5. **Difficulty of course tasks:** SD2 says null, SD7 adds a nullable column. I read the column if present.
6. **Replacement timing:** Contract 5.5 says `generate_*` replaces the active session, SBX-13 says Cancel keeps the old one. CR-4.

## 6. Change requests (the given files cannot change, SD1)

* **CR-1** Server-side persistence of quiz selections and standalone task drafts (QZ-6, QZ-16, QZ-17, SBX 6.4.4): needs an endpoint such as `PUT /api/v1/quiz/{id}/answers` and `PUT /api/v1/task/{id}/draft`, or a field on the views. Until then, local only.
* **CR-2** `SolutionView.explanation` has no source: `AuthoredTask` has no explanation field and the contract gives `solution` no AI call. It is a fixed note. Fix: add `explanation` to `AuthoredTask`, or allow one Gemini call.
* **CR-3** A misconception note per incorrect option (QZ-12) needs a field on `AuthoredQuestion` and `QuizResultItem`.
* **CR-4** A pending state for generated sessions (SBX-13, QZ-14, EPH-3): `generate_*` would create the session as `pending` and an activate call would replace the active one.
* **CR-5** Hidden-test failure categories (SBX-4) need a field on `AuthoredTest`; generic text is used (approved).

## 7. Assumptions (all decisions are listed; the first 21 were accepted at "go")

* Test indices are 0-based, visible tests first. `TaskView.supported_languages` is the task language only.
* New tables `code_submissions` and `task_state`, server only, deleted with the session or the course. Idempotency keys are bound to a request hash (task, language, source).
* A quiz is final after its first submission; a second submission with a new key returns the first result; the same key with other answers is 409.
* Events are recorded before the attempt row is written (a crash between the two would replay with 0 points). Points are the sum of `coding_submitted` and `coding_first_pass`.
* `active_seconds` for code is the time since the previous server use of the task, capped at 30 minutes (0 for a course task with no prior use). PARTIAL by nature.
* `GET /quiz/active` and `GET /task/active` extend the session by 24 h.
* Review text is streamed as Markdown with five fixed headings and is not stored.
* A hint is refused if it contains the whole reference solution or 80% of its substantial lines; a reference shorter than 20 characters cannot be protected this way.
* Quizzes are generated in batches of 10; a task has at most 8 tests (3 visible, up to 5 hidden) so the 60 s job limit holds.
* `QuizResult.incorrect` counts answered-but-wrong; `unanswered` is separate; `percent` counts unanswered as wrong. An empty `answers` object is rejected, so the browser must send every question id (null if unanswered).
* A hidden-test crash shows only a generic message; its error text is never sent.
* The sandbox slot lives 90 s (the lease stays 180 s). CPU seconds are charged after the run from harness timings, plus 2 s of estimated compile time for C++ and Java; the 80% check happens before the next lease.
* The harness changes of Appendix F (minimal environment, output to files, process-group kill) are justified by runs against the original (`sandbox/README.md`).
* `authored` models, schemas and wire files are used unchanged.

## 8. What other agents must know (needs from other agents)

* **Agent 2:** include both routers; `limits` activities `run`, `submit`, `quiz_attempt` and `limits.charge/refund/build_items/gemini_items` as in Appendix E; `events.record` with the keywords I pass (`type`, `ref_key`, `idempotency_key`, `course_id`, `activity_id`, `payload`); `app.slots.gemini_slot`; `profile.learner_summary(db, user_id).text`; `sse`/`sse_response`; the daily cron reads the three SD4 counters and never writes them; the purge job (`purge_expired`) must keep deleting `ephemeral_sessions` by `expires_at` so my tables cascade.
* **Agent 3:** chat delete must remove `ephemeral_sessions` whose `payload->>'source_session_id'` is the deleted chat (both kinds); call `generate_*`/`author_*` with the contract signatures; store course tests as `AuthoredTest.model_dump()` objects (visible in `coding_task_defs.visible_tests`, hidden in `coding_task_secrets.hidden_tests`), add `coding_task_defs.difficulty`; import `practice_tasks.course_task_state` lazily; a coding activity is complete when its attempt row has `correct = total`; course quizzes call `judge.score_quiz`.
* **Agent 6:** send an `Idempotency-Key` UUID header on submit and quiz submit; send every question id in `answers`; handle `404` with `details.reason` of `replaced` or `expired`; test indices are 0-based; hold quiz selections and drafts locally (CR-1); show "Feedback refers to your submission #N"; `review` is an SSE route (`status`, `token`, `done` or `error`).
* **Agent 1:** nothing beyond the baseline; `docs/DATABASE.md` should list `code_submissions` and `task_state` as server-only.

## 9. Settings and manual steps

New: `VERCEL_DEPLOY_HOOK_URL` (optional GitHub secret); `SANDBOX_SNAPSHOT_PREVIOUS` (a Vercel variable written by the publish step, never read by the API). Existing: `SANDBOX_SNAPSHOT_ID`.

1. Run the commands in section 2, fix any `ruff format`, `mypy` or SQL findings.
2. `cd sandbox && npm install`, commit `package-lock.json`.
3. Add the GitHub secrets (`VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`, optionally `VERCEL_DEPLOY_HOOK_URL`) and run the `snapshot` workflow once by hand. Confirm the self-test prints 12 PASS lines and that `SANDBOX_SNAPSHOT_ID` appears in the project.
4. Pin the two action tags in `snapshot.yml` to commit SHAs.
5. Check the unverified names listed in `sandbox/README.md` (SDK calls, packages, versions, quotas) and gates IG-4, IG-5, IG-8.
