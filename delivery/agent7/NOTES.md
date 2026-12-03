# Agent 7 — Courses, Dashboard, Analysis: delivery notes

Delivered as `agent7_4.zip`: batches 1–4 in one archive (shared libraries and Course Library; learning interface and outline; Dashboard; Analysis; notes).
All paths are under `web/` except this file. No new configuration or environment variables.

## What was verified, and what was not

| Check | Result |
|---|---|
| Syntax of all 103 `.ts`/`.tsx` files | PASS (TypeScript parser, 0 problems) |
| Strict type check (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, …) | PASS, 0 errors, **against my own stubs** of React, Next, zustand, lucide and the Agent 5/6 contract signatures. Not the real packages. |
| Unit tests of all pure logic (107 tests: courses, dashboard, analysis) | PASS on a local `node:test` shim of `describe/it/expect` |
| Forbidden patterns (`any`, `@ts-ignore`, `dangerouslySetInnerHTML`, `localStorage`, `NEXT_PUBLIC_*`, `"use client"` on a page, `learning_events` read) | none found (grep) |

`UNVERIFIED:` the real toolchain was not available (no network, no repo). Run after assembly:
`cd web && npm run typecheck && npm run lint && npx vitest run tests/courses tests/dashboard tests/analysis`
`UNVERIFIED:` every screen at 1440 / 768 / 390 px in both themes (acceptance item 5), keyboard and screen-reader behaviour, and all component behaviour with the real UI kit. No component tests (React Testing Library) and no Playwright tests were written.
`UNVERIFIED:` the tests import `@/…`; `vitest.config.ts` must map `@` to the `web` root (Agent 5).

## Files

**Courses**
- `app/(app)/courses/{page,loading,error}.tsx`, `[courseId]/{page,loading,error}.tsx`, `[courseId]/outline/{page,loading,error}.tsx`
- `components/courses/`: `CourseLibrary, CourseCard, CourseMenu, DeleteCourseDialog, DeleteCourseButton, GeneratingProgress, LinkButton, OverflowMenu` (library); `CourseViewer, CourseHeader, CourseFooter, ReadingStage, CodingStage, QuizStage, LockedNotice, ActivityTypeChip, stageTypes, useAdvance` (learning interface); `OutlineView` (outline); matching `*.module.css`
- `lib/courses/`: `types` (all row shapes), `rows` (runtime guards), `queries` (RLS reads), `status`, `outline`, `reading`, `completion`, `navigation`, `errors`, `ids`, `session`, `api`, `useJobPolling`, `useOpenActivity`, `useReadingProgress`, `useCompletion`
- `lib/stores/courses.ts`, `tests/courses/{status,outline,completion}.test.ts`

**Dashboard**
- `app/(app)/dashboard/{page,loading,error}.tsx`
- `components/dashboard/`: `DashboardHeader, sections, BoxFrame, BoxState, AccentButton, CoursesBox, CoursesViewAll, CourseListItem, RemindersBox, RemindersOverlay, ReminderItem, ReminderTypeChip, AddReminderButton, ReminderModalHost, DateField, CalendarBox, SubjectsPanel, AddSubjectModal, SubjectDetail, UpdatingNote, PendingWatcher, useAsyncAction` + `dashboard.module.css`, `calendar.module.css`
- `lib/dashboard/`: `types, dates, reminders, calendar, subjects, validation, messages, actions, queries, store`
- `tests/dashboard/{dates,reminders,calendar,subjects}.test.ts`

**Analysis**
- `app/(app)/analysis/{page,loading,error}.tsx`
- `components/analysis/`: `SkillRadar, TutorInsightsCard, Heatmap, sections` + `analysis.module.css`
- `lib/analysis/`: `types, radar, heatmap, insights, copy, queries`
- `tests/analysis/{radar,heatmap,insights}.test.ts`

Differences from the plan I posted: no per-component `icons.tsx` (icons come from the kit and, per SD11, single `lucide-react` imports); `lib/dashboard/store.ts` instead of a store under `lib/stores/` (that folder is not mine except `courses.ts`); `SubjectsPanel/SubjectDetail/AddSubjectModal` replace the separate card and row files; `DashboardHeader` and `sections` are new.

## Acceptance checklist

Status words: **PASS** = implemented and covered by a passing unit test. **IMPL** = implemented, type-checked against stubs, not run. **PARTIAL** = known gap (reason given). **n/a (FE)** = back-end only.

### Courses
| ID | Status | Proof / note |
|---|---|---|
| CRS-1, 3, 4, 5, 6 | n/a (FE) | Back end. The front end reads rows through RLS (`lib/courses/queries.ts`). |
| CRS-2 | PASS | Generating card with stage and step, 3 s polling, stop on hidden tab / terminal: `GeneratingProgress`, `useJobPolling`; labels tested in `status.test.ts`. Failed card shows the stored `error_code`. |
| CRS-7 | IMPL | `CourseHeader`, `CourseFooter`: title, module, type chip, "Step n of N · p%", Outline top-right, button bottom-right. |
| CRS-8 | PASS | Next vs Continue and the disabled-reason texts: `status.test.ts`. |
| CRS-9 | PARTIAL | Next step comes from the server (`nextDestination`, tested). Direct URL to a later step redirects to the current step with a toast (`CourseViewer`). Scroll is saved in `sessionStorage` only, lost on a new device (SD6). |
| CRS-10 | IMPL | `OutlineView`: objectives, modules, icon + text status, overall %. |
| CRS-11 | PARTIAL | Back, Esc, browser back return through history (`OutlineView`). Editor text is kept by Agent 6's drafts; quiz answers and scroll in `sessionStorage` (SD6). |
| CRS-12 | PARTIAL | Locked rows visible, not openable, message "Complete 'X' first" (`outline.ts` tested). **The locking rule is my assumption** (see A2); the server `open` stays authoritative. |
| CRS-13 | IMPL | The outline page never calls `open` or `complete`. |
| CRS-14 | PASS by design | The front end only displays `courses.percent_complete` / `CourseProgress`; no percentage is computed anywhere. |
| CRS-15, 16, 17 | n/a (FE) | Server rules. Status shown comes from `course_progress.status`; opening and a disabled Next send nothing. |
| CRS-18 | PASS | `completion.test.ts`: saved only after the server answered; a failure shows the error, a Retry that reuses the idempotency key, and never completion. |
| CRS-19 | IMPL | Every screen reads the same server rows and refreshes with `router.refresh()`. |
| CRS-20 | IMPL | `DeleteCourseDialog`: names the course, explains what is removed and what is not; also cancels a generating course. |

### Dashboard
| ID | Status | Proof / note |
|---|---|---|
| DSH-C1…C4 | IMPL | `CoursesBox`, `CoursesViewAll`, `CourseListItem`, `DeleteCourseDialog`. Progress is the server value. |
| DSH-R1, R2 | PASS | `nearestActive` overdue-first, relative wording: `reminders.test.ts`, `dates.test.ts`. |
| DSH-R3 | PASS/IMPL | Grouping, filters, search tested; overlay is `RemindersOverlay`. |
| DSH-R4 | PASS | `reminderStatus` is computed in the user's time zone (`todayIn`, tested). |
| DSH-S1, S2 | IMPL | `SubjectsPanel`; order by `updated_at` (tested). |
| DSH-S3 | PASS | Validation, duplicates, trailing empty row, limits: `subjects.test.ts`; UI in `AddSubjectModal`. |
| DSH-S4 | IMPL | Duplicate-click guard (`useAsyncAction`), input kept on failure. The atomic save is the server's. |
| DSH-S5 | IMPL | `SubjectDetail`: statuses, Why?, rename, add/rename/remove topic, delete subject. |
| DSH-S6 | PASS | `subjectProgress`, including 0 topics. |
| DSH-T1…T3, T6 | n/a (FE) | Server. |
| DSH-T4 | PARTIAL | "Updating" and the dead-letter text appear with live refresh every 3 s (`PendingWatcher`). `topic_match_jobs` has no topic reference, so the indicator shows on **all** subjects while anything is pending (A8). |
| DSH-T5 | PARTIAL | Why? shows title, level, weight, score, date and the pending count, from columns Agent 2 adds (SD8, `UNVERIFIED`). If that read fails the panel says so and the rest still works. |
| DSH-K1, K3, K4, K5 | PASS/IMPL | Grid, labels and arrow keys tested (`calendar.test.ts`); `CalendarBox`. |
| DSH-K2 | PARTIAL | Deadline and assigned markers without duplicates, "+N" when more than two. **Dots, not text labels** in the cell, as in F-1; titles are in the day panel. |
| DSH-M1…M5 | PASS/IMPL | Validation tested (`subjects.test.ts`); server 422 field messages mapped; defaults = today; `ReminderModalHost`. |

### Analysis
| ID | Status | Proof / note |
|---|---|---|
| ANL-R1, R2 | PASS/IMPL | Parsing and geometry tested; inline SVG, hollow marker, "2/3 coding tasks", tooltip panel, table always in the DOM (`SkillRadar`). |
| ANL-R3 | PASS | Delta from the older snapshot in the browser, as Agent 3 specified (`scoreDelta`, `thirtyDaysBefore`). |
| ANL-R4, R5 | n/a (FE) | Server. |
| ANL-T1 | PASS/IMPL | Action links tested (`insights.test.ts`). Insight text goes through `MarkdownView`; no key-phrase highlight (A9). |
| ANL-T2 | n/a (FE) | Daily job is the server's. |
| ANL-T3 | IMPL | "Do a few activities to unlock insights" with Quiz and Sandbox shortcuts. |
| ANL-T4 | n/a (FE) | Server. |
| ANL-T5 | IMPL | Feedback is shown only after the server accepted it. |
| ANL-H1 | PASS/IMPL | Months from the first activity (tested), Monday start, future days disabled, empty state. |
| ANL-H2 | n/a (FE) | Server. |
| ANL-H3 | IMPL | Colour + texture + printed count per level (`analysis.module.css`); legend with 5 levels. |
| ANL-H4 | PASS | Counts = points ÷ weight (`heatmap.test.ts`). Hover, focus and tap show date, level, count, breakdown. |
| ANL-H5 | PASS by design | `local_date` is never converted. |
| ANL-H6 | IMPL | One month per request from `daily_activity`. |

### START_HERE checklist
1 see tables above · 2 course quiz and coding task use Agent 6 components with the §7.4 props: IMPL · 3 failed completion save never shows completion: PASS · 4 heatmap level/count/breakdown with colour + texture and radar table alternative: IMPL · 5 screens match UX in both themes: **UNVERIFIED** · 6 typecheck/lint/vitest: **UNVERIFIED** (see above).

## What other agents must know

**Agent 1 (docs, runbook)**
- Nothing new to deploy: no new environment variable, route handler or migration comes from my side.
- Please confirm the browser-readable tables and my column list in `docs/DATABASE.md` (change request 6). Until then every RLS read of mine is `UNVERIFIED`.
- `vitest.config.ts` must map `@` to the `web` root, or my tests do not resolve their imports.

**Agent 2 (Dashboard data)**
- `lib/dashboard/queries.ts` reads `topic_evidence(topic_id, weight, confidence, basis, level, title, occurred_at, assessment_pct)` and `topic_match_jobs(status)` through the browser-readable path. If a column is missing, the "Why?" panel degrades to a message; the Subjects box keeps working.
- `topic_match_jobs` has no topic reference, so "Updating" shows on all subjects (change request 2).

**Agent 3 (courses and insights)**
- I read `courses.percent_complete`, `modules_ready`, `modules_total`, `error_code`, `job_id`, `course_activities.content_state` and `config.pass_threshold` exactly as in your JSON SHAPES. I never compute a percentage.
- I call `POST …/activities/{aid}/open`, `…/complete` (also again on a completed activity, to get `next_activity_id`, SD7), `…/quiz/{aid}/submit`, and `DELETE /v1/courses/{id}`. Every complete and submit sends an `Idempotency-Key`; a retry of the same attempt reuses the key.
- A locked activity must answer 422 `validation_error` with `details.reason == "activity_locked"` (409 is tolerated). The student is redirected to the current step when they asked for a later one by URL.
- A quiz result below `pass_threshold` never triggers `complete`; the front end re-opens the activity for a re-shuffled quiz.
- Insight actions open `/chat?mode=code|quiz&topic=…`, `/chat?topic=…` or `/courses/{id}` exactly as you suggested.

**Agent 5 (UI kit and shell)**
- I use `Button, IconButton, Field, TextInput, Select, Checkbox, Segmented, Chip, Card, Modal, ConfirmDialog, ProgressBar, Skeleton, Spinner, EmptyState, ErrorState, PageHeader, LimitNotice, MarkdownView`, `toast`, `registerReset` (`@/lib/stores/registry`), `formatLocal`, `requireUser` (`@/lib/session`) and `ROUTES`, with the contract signatures. If a path or callback shape differs, see A6 and A15.
- Missing in the kit: a yellow accent button, a button that is a link, a visually hidden label for `Field` (change request 1).
- The shell must give the course page a bounded height: I use `--course-h` (default `calc(100dvh - 40px)`, `calc(100dvh - 140px)` below 600 px) so the reading scrolls inside its card.

**Agent 6 (Sandbox, Quiz, Chat)**
- Course coding: `SandboxWorkspace` with `mode="course"`, `course={{courseId, activityId}}`, `initialSource` from the activity draft and `onPassed(result)`. I complete the activity with `result.attempt_id` only when `result.verdict === "passed"`.
- Course quiz: `QuizPlayer` with `submit`, `resumeAnswers` and `onAnswersChange`. I do not use `onFinished`; the completion starts inside my `submit` wrapper. I show my own "Retry quiz" button.
- Chat must accept `/chat?mode=<code|quiz|course>&topic=<text>` and never auto-send (SD3).

## Assumptions (`ASSUMPTION:`)

- **A1** Contract wins over TD: `api(path, init)` has no token argument. `ActivityView` locked answers are recognised as 422 or 409 with `details.reason == "activity_locked"`.
- **A2** Outline status rule: an activity is "available" when every required activity before it is complete, otherwise "locked" (CRS-9, CRS-12). W-16 shows a reading after the current step as "Available", which this rule would show as "Locked" if that reading is required. The server `open` decides; a rejected open shows the locked notice.
- **A3** Route `/courses/[courseId]?activity=<id>` opens a specific activity; without it, `course_progress.current_activity_id`.
- **A4** Quiz pass check: `percent ≥ config.pass_threshold × 100`; `null` threshold means any submit completes. A failed attempt does not call `complete`; Retry re-opens the activity to get a re-shuffled quiz (SD7).
- **A5** `ReadingContent.scroll_position` is a fraction 0–1. Reading gate: 5 s dwell for a short reading, ≥ 90 % scroll for a long one.
- **A6** UI-kit callbacks: `Select.onChange(value)`, `Segmented.onChange(value)`, `Checkbox.onChange(checked)`; `TextInput` passes `data-*` attributes through to the input; `Modal` and `ConfirmDialog` can be stacked; `Chip` accepts an icon inside its children.
- **A7** Components imported as named exports: `SandboxWorkspace`, `QuizPlayer`, `MarkdownView`. `onPassed` may fire for a non-passing result, so I check `result.verdict === "passed"`.
- **A8** One pending/dead count of `topic_match_jobs` is applied to every subject and topic (no per-topic link exists).
- **A9** The "key phrase in Sun yellow" of F-10 is not implemented: it would need parsing model text. All model text is rendered by `MarkdownView` only.
- **A10** Heatmap cell number = readings + quizzes + tasks of the day; the first-pass bonus is listed in the details but not added to the number.
- **A11** `courses.topic` for "Try again in Chat" comes from `chat_resources.summary.topic`, with the title as fallback. The link is `/chat?mode=course&topic=…` (SD3).
- **A12** The radar draws a missing dimension at the centre (no area) with a hollow marker 12 units out on its axis, so several hollow markers do not overlap.
- **A13** `open` is a POST that needs the browser token, so `useOpenActivity` calls it from an effect on mount. This is the single deliberate exception to "no fetch in `useEffect`" (TD §6.8).
- **A14** Dashboard Add Reminder opens with the selected calendar day as the deadline when a day is selected, otherwise today (DSH-M5).
- **A15** CSS tokens used with fallbacks: `--text, --text-muted, --glass, --glass-line, --glass-hover, --solid, --canvas, --sun-100…600, --ink-50…900, --danger, --hatch-line, --font-body, --font-display, --font-mono`. If Agent 5 names them differently, a search-and-replace fixes it; the fallbacks keep screens usable meanwhile.
- **A16** Icons imported from `lucide-react`: `MoreHorizontal, List, Circle, FileText, GraduationCap, ThumbsUp, ThumbsDown`.

## Change requests

1. **Agent 5, UI kit:** `Button variant="accent"` (yellow, F-2). I built `components/dashboard/AccentButton.tsx` and a `accent` variant in `LinkButton`; both can be deleted once the kit has it. Also an `href` variant of `Button` (I use `LinkButton`) and a visually-hidden label option for `Field`.
2. **Agent 2 / Agent 3, topic matching:** expose which topics a pending `topic_match_jobs` row can affect, so "Updating" can be shown on the right cards only (DSH-T4).
3. **Agent 3 / Agent 6, server drafts:** reading scroll position and quiz answers live in `sessionStorage` because `PUT …/draft` is coding-only (SD6). A server draft for them would make CRS-9 and CRS-11 complete across devices.
4. **Agent 3, outline gating:** return a `locked` flag (or document the rule) per activity so the outline does not need A2.
5. **Agent 6:** `/chat?mode=<code|quiz|course>&topic=<text>` prefill (SD3), named exports `SandboxWorkspace` and `QuizPlayer`, and whether `QuizPlayer` offers its own Retry (I provide one in the footer).
6. **Agent 1, `docs/DATABASE.md`:** confirm the client-readable tables and the columns I select (all `UNVERIFIED`): `courses(id,title,description,objectives,generation_state,job_id,required_count,percent_complete,modules_total,modules_ready,error_code,created_at)`, `course_modules`, `course_activities(id,course_id,module_id,position,type,title,required,content_state,config)`, `course_progress(course_id,status,current_activity_id,last_opened_at)`, `activity_completions(activity_id)`, `chat_resources(kind,ref_id,summary)`, `subjects`, `subject_topics`, `reminders`, `topic_evidence(+level,title,occurred_at,assessment_pct)`, `topic_match_jobs(status)`, `radar_snapshots`, `tutor_insights`, `daily_activity`.
