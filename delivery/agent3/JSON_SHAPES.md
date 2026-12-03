# JSON SHAPES (Agent 3 -> Agent 7)

Every object is always present with all keys (null where a value is absent). Numbers are plain JSON numbers.

## radar_snapshots  (column `methodology_version` is an integer, currently 1)

`scores`: exactly five keys, each a number 0-100 with one decimal, or `null` when the dimension is below its minimum
evidence (the UI then shows "Not enough data yet" with a hollow marker).

    { "theory": 72.5, "logic": null, "languages": 40.0, "accuracy": 81.3, "speed": null }

`evidence_counts`: the same five keys, each `{ have, need, unit }`:

    {
      "theory":    { "have": 12, "need": 10, "unit": "conceptual questions", "concepts_have": 4, "concepts_need": 3 },
      "logic":     { "have": 2,  "need": 3,  "unit": "coding tasks" },
      "languages": { "have": 6,  "need": 5,  "unit": "concepts", "by_language": { "python": 55.0, "java": 20.5 } },
      "accuracy":  { "have": 9,  "need": 5,  "unit": "scored items" },
      "speed":     { "have": 1,  "need": 5,  "unit": "timed correct activities" }
    }

`concepts_have` / `concepts_need` exist only on `theory`; `by_language` only on `languages` (languages with evidence only).
The "vs 30 days ago" delta is computed by the browser from older snapshot rows.

## tutor_insights

- `text`: one or two short observations separated by a blank line.
- `action`: null or one of `"practice_topic" | "continue_course" | "review_concept" | "take_quiz"`.
  The required field of `evidence_ref` is `topic` for practice_topic / take_quiz / review_concept and `course_id` for
  continue_course; if it is missing the server stores `action = null`, so a button never needs a fallback.
- `evidence_ref`: null or

      { "topic": "recursion", "course_id": null, "activity_id": null, "dimension": "logic", "events": 5, "since": "2026-11-20" }

  `dimension` is a radar key or null; `since` is a local date (YYYY-MM-DD); `events` is the number of events behind it.
- Suggested buttons: practice_topic -> `/chat?mode=code&topic=...`; take_quiz -> `/chat?mode=quiz&topic=...`;
  review_concept -> `/chat?topic=...` (no mode); continue_course -> `/courses/<course_id>`.

## daily_activity.breakdown  (written by Agent 2's record_learning_event; shape stated here because the PRD assumed counts)

Object keyed by event type; each value is the POINTS earned that day for that type (a key is absent when there are none):

    { "reading_completed": 2, "quiz_submitted": 4, "coding_submitted": 2, "coding_first_pass": 1 }

Counts for the day details: reading_completed points / 1, quiz_submitted points / 2, coding_submitted points / 2,
coding_first_pass points / 1 (a bonus). Submissions beyond the daily cap of 3 add 0 points and never appear.

## course_activities.config  (never holds keys or hidden tests)

    { "estimated_minutes": 8 }                       // reading
    { "language": "python" }                         // coding
    { "pass_threshold": 0.7, "question_count": 8 }   // quiz; pass_threshold is a fraction 0-1, null = submit only

## courses (new and relevant columns)

| Column | Type | Meaning |
|---|---|---|
| generation_state (existing) | text | queued, generating, ready, failed |
| modules_total | smallint | set at outline time, never changes |
| modules_ready | smallint | 0..modules_total, for "Generating (n/N modules)" |
| percent_complete | smallint | 0..100, maintained by the completion function: floor(required done x 100 / required total) |
| error_code | text, nullable | set when generation_state = 'failed' |
| required_count (existing) | int | fixed at outline time |

Also added: `course_activities.content_state` ('pending' | 'ready'; the outline shows pending activities as not yet
generated); `courses.source_session_id`, `topic_key`, `level_key` (internal).
Library status: queued/generating -> "Generating (modules_ready/modules_total)"; failed -> "Failed"; otherwise
`course_progress.status` (not_started, in_progress, completed). The job id is `courses.job_id`, polled through
`GET /api/v1/jobs/{id}` (the `jobs` table is not browser-readable).

## chat_resources (browser-readable result cards)

Columns to select: `id, kind, ref_id, title, summary, state, created_at`. `title` is a NEW column (text); `href` is built
by the client ("/quiz", "/sandbox", "/courses/<ref_id>"). `summary` always contains `message_id` (the assistant message the
card belongs to). Course card summary: `{ "message_id": "<uuid>", "topic": "...", "level": "..." | null }`.
`state` follows the temporary item: 'available' -> 'replaced' or 'expired' automatically.

## SSE `done.usage` of POST /chat/sessions/{id}/messages (Agent 6)

Always `tokens_estimate` (int, characters / 4; the provider returns no usage in a stream). Optional keys, each only when it applies:

    "offer":   { "modes": ["quiz"] | ["code"] | ["quiz","code"] | ["course"], "topic": "SQL joins" }   // no mode on, text asks for one
    "clarify": { "modes": ["code"] }                                                                   // mode on, no topic: the answer is one question
    "errors":  [ { "mode": "quiz", "code": "ai_invalid_output", "message": "..." } ]                    // failed modes; same fields as GenerateResponse.errors

On a replay of a stored answer `usage` is `{}` (offer and clarify are not stored). Cards are in `done.resources`; every `summary`
has `message_id`. Retry of a failed mode: POST /generate with the ORIGINAL client_message_id and `modes: [<failed mode>]`.

## Error `details` the course endpoints use (Agent 7)

| HTTP | code | details |
|---|---|---|
| 422 | validation_error | `reason` = `activity_locked` (+ `blocked_by`: title of the activity to finish first), `activity_not_ready`, `attempt_required`, `attempt_invalid`, `attempt_not_passing`, `not_a_quiz`, `not_a_coding_activity`, `course_incomplete` |
| 409 | job_in_progress | another course of this user is still being generated |
| 409 | idempotency_conflict | the quiz Idempotency-Key was used with different answers |
| 429 | limit_reached | `activity` = `courses_stored` or `courses_in_progress`, `scope` = `user`; NO `resets_at` (a capacity limit, not a time window) |

## Job poll: GET /api/v1/jobs/{id}

`status`: queued | running | done | failed | dead. `progress.stage`: queued | outline | modules | activities | finishing.
`progress.step` / `total_steps`: steps saved so far and in total (outline + modules + coding tasks and quizzes + finish);
`total_steps` is 0 until the outline exists. Read `error_code` only when `status = failed`. `course_id` is set from the start.
The same course id is reused when a failed course is resumed (a new job id, the same course).

## ActivityView notes (Agent 7)

* Quiz: option ids `a`-`d` keep their meaning, the ORDER is reshuffled on every open; `started_at` is the time of opening; `expires_at` is null.
* Coding: `coding.id` is the activity id (what the sandbox endpoints accept as `task_id` for a course task); `supported_languages` has one entry;
  `hint_level` / `solution_viewed` come from Agent 4 (0 / false until provided); `draft` holds the saved code.
* Reading: `scroll_position` is always null (kept in the browser, SD6).
* Pass or fail of a quiz: compare `QuizResult.percent` with `course_activities.config.pass_threshold x 100` (null = submit only); the client reads that column through RLS.

## Events written by Agent 3 (payload keys of SD2)

`reading_completed`: `{ title, topic (= module title), dwell_seconds (null: not sent by the client), course_id, activity_id }`, ref_key `reading:<activity id>`.
`quiz_submitted` (course quizzes): `{ percent, correct, total, difficulty (null), source: "course", active_seconds, topic, per_topic, items }`, ref_key `course-quiz:<activity id>`.

## SQL function for Agent 2's reset endpoint

`reset_chat_summaries(p_user uuid) returns integer`: clears the rolling summaries of the user's chats, keeps the messages (PRD CHAT-29).
