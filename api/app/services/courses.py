"""Courses (PRD 6.6, CRS-1..20): starting a generation, reading a job, opening and completing activities, scoring a
course quiz, drafts and deletion. The generation itself runs as short steps in app/steps/courses.py.

Rules kept here, in code and in the SQL functions of migrations 0031-0032 (never in the browser):
* CRS-5/14/15/16: the required count is fixed at outline time; progress = completed required / total required, floored
  by the completion function; opening never changes it; a repeated completion adds nothing.
* Gating: an activity opens only when every earlier required activity is complete (422 `activity_locked`).
* Keys: answer keys and hidden tests are read only through `course_quiz_keys` while scoring; no view model contains them.
"""

from __future__ import annotations

import logging
import random
import re
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Final, cast
from uuid import UUID

from postgrest.exceptions import APIError

from app import events, jobs, limits
from app.errors import AppError
from app.schemas.courses import (
    ActivityView,
    CourseProgress,
    GenerateCourseRequest,
    GenerateCourseResponse,
    JobProgress,
    JobStatus,
    ReadingContent,
    SaveDraftRequest,
    SubmitCourseQuizRequest,
)
from app.schemas.quiz import QuizOptionView, QuizQuestionView, QuizResult, QuizResultItem, QuizView
from app.schemas.sandbox import TaskView, VisibleTest

if TYPE_CHECKING:
    from supabase import AsyncClient

    from app.config import Settings

log = logging.getLogger("lumia")

COURSE_GEMINI_ITEMS: Final = 16  # AI requests per course generation (PRD UL-3); the caller charges them up front
DEFAULT_MAX_STORED: Final = 10  # DAT-4
DEFAULT_MAX_IN_PROGRESS: Final = 3
MAX_ACTIVE_SECONDS: Final = 7200
OPTION_IDS: Final = ("a", "b", "c", "d")
_ACTIVITY_COLS = "id,course_id,module_id,type,title,required,config,content_state"


# ---- database errors raised by the SQL functions (errcode P0001, stable message) ---------------------------
def _db_message(exc: APIError) -> str | None:
    if getattr(exc, "code", None) != "P0001":
        return None
    return str(getattr(exc, "message", "") or "")


def _activity_error(message: str) -> AppError:
    if message.startswith("activity_locked"):
        title = message.partition(":")[2]
        return AppError(
            422,
            "validation_error",
            f"Complete \u201c{title}\u201d first." if title else "Complete the earlier activities first.",
            reason="activity_locked",
            blocked_by=title or None,
        )
    table: dict[str, tuple[int, str, str, str]] = {
        "activity_not_found": (404, "not_found", "That activity was not found.", ""),
        "course_not_found": (404, "not_found", "That course was not found.", ""),
        "activity_not_ready": (
            422,
            "validation_error",
            "This part of the course is still being generated.",
            "activity_not_ready",
        ),
        "attempt_required": (422, "validation_error", "Submit your work first.", "attempt_required"),
        "attempt_invalid": (
            422,
            "validation_error",
            "That submission does not belong to this activity.",
            "attempt_invalid",
        ),
        "attempt_not_passing": (
            422,
            "validation_error",
            "The submission does not meet the requirement yet.",
            "attempt_not_passing",
        ),
        "idempotency_conflict": (
            409,
            "idempotency_conflict",
            "That request key was already used for a different request.",
            "",
        ),
    }
    status, code, text, reason = table.get(message, (500, "internal_error", "Something went wrong.", ""))
    return AppError(status, cast(Any, code), text, **({"reason": reason} if reason else {}))


def _start_error(message: str) -> AppError | None:
    if message == "job_in_progress":
        return AppError(409, "job_in_progress", "Another course is still being generated. Wait for it to finish.")
    if message in ("courses_stored", "courses_in_progress"):
        text = (
            "You have reached the limit of stored courses. Delete one to create another."
            if message == "courses_stored"
            else "You have too many courses in progress. Finish one to start another."
        )
        return AppError(429, "limit_reached", text, activity=message, scope="user")  # a capacity limit: no resets_at
    if message in ("course_not_found", "course_not_failed"):
        return AppError(404, "not_found", "That course was not found.")
    return None


def _rows(res: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], res.data or [])


def normalize_key(text: str | None, limit: int = 200) -> str:
    """Cache and resume key: lower case, no punctuation, single spaces."""
    return " ".join(re.sub(r"[^a-z0-9+# ]+", " ", (text or "").lower()).split())[:limit]


def course_charge_items(cfg: Settings, user_id: str, now: datetime) -> list[Any]:
    """What starting a course costs: one `course_gen` unit and the Gemini backstop. Used by the route and by the refund."""
    return [
        *limits.build_items(cfg, user_id, "course_gen", now),
        *limits.gemini_items(cfg, user_id, now, COURSE_GEMINI_ITEMS),
    ]


# ---- starting a generation (Contract 5.6) -------------------------------------------------------------------
async def start_course(
    db: AsyncClient,
    cfg: Settings,
    user_id: str,
    *,
    topic: str,
    level: str | None,
    goals: str | None,
    source_session_id: str | None,
) -> GenerateCourseResponse:
    """Create the course row (limits and one-at-a-time are enforced in SQL), the job row and the workflow run.
    Does NOT charge: the caller (route or chat) did. `reused` is true when the outline will come from the cache or a
    failed course of the same topic and level is resumed with its completed parts."""
    topic = topic.strip()
    tk, lk = normalize_key(topic), normalize_key(level, 60)
    use_cache = not (goals or "").strip()
    job_input = {"topic": topic, "level": level, "goals": goals, "use_cache": use_cache}

    failed = _rows(
        await db.table("courses")
        .select("id")
        .eq("user_id", user_id)
        .eq("generation_state", "failed")
        .eq("topic_key", tk)
        .eq("level_key", lk)
        .limit(1)
        .execute()
    )
    cached = False
    if use_cache and not failed:
        cached = bool(
            _rows(
                await db.table("course_outline_cache")
                .select("topic_key")
                .eq("topic_key", tk)
                .eq("level_key", lk)
                .limit(1)
                .execute()
            )
        )

    try:
        if failed:
            course_id = str(failed[0]["id"])
            job_id = await jobs.create_job(db, user_id, "course_generation", {**job_input, "course_id": course_id})
            try:
                await db.rpc(
                    "restart_course_generation", {"p_user": user_id, "p_course": course_id, "p_job": job_id}
                ).execute()
            except APIError:
                await jobs.update_progress(db, job_id, status="failed", error_code="job_in_progress")
                raise
        else:
            course_id = str(
                (
                    await db.rpc(
                        "create_course_for_generation",
                        {
                            "p_user": user_id,
                            "p_title": topic[:200],
                            "p_topic_key": tk,
                            "p_level_key": lk,
                            "p_source_session": source_session_id,
                            "p_max_stored": int(getattr(cfg, "max_courses_stored", DEFAULT_MAX_STORED)),
                            "p_max_in_progress": int(getattr(cfg, "max_courses_in_progress", DEFAULT_MAX_IN_PROGRESS)),
                        },
                    ).execute()
                ).data
            )
            try:
                job_id = await jobs.create_job(db, user_id, "course_generation", {**job_input, "course_id": course_id})
                await (
                    db.table("courses").update({"job_id": job_id}).eq("id", course_id).eq("user_id", user_id).execute()
                )
            except Exception:
                await db.rpc(
                    "fail_course", {"p_user": user_id, "p_course": course_id, "p_error": "internal_error"}
                ).execute()
                raise
    except APIError as exc:
        mapped = _start_error(_db_message(exc) or "")
        if mapped is not None:
            raise mapped from exc
        raise

    try:
        await jobs.start_workflow(
            cfg, "course-generation", {"job_id": job_id, "user_id": user_id, "course_id": course_id}
        )
    except Exception:
        log.exception("could not start the course workflow")
        await db.rpc("fail_course", {"p_user": user_id, "p_course": course_id, "p_error": "internal_error"}).execute()
        await jobs.update_progress(db, job_id, status="failed", error_code="internal_error")
        raise AppError(500, "internal_error", "Course generation could not be started. Please try again.") from None
    return GenerateCourseResponse(job_id=job_id, course_id=course_id, reused=bool(failed) or cached)


async def generate_course(
    db: AsyncClient, cfg: Settings, user_id: str, body: GenerateCourseRequest
) -> GenerateCourseResponse:
    """POST /v1/courses/generate: charge `course_gen` and the Gemini backstop, then start. A start that is refused
    (another generation running, a capacity limit) is refunded."""
    now = datetime.now(UTC)
    items = course_charge_items(cfg, user_id, now)
    await limits.charge(db, cfg, items, now)
    try:
        return await start_course(
            db, cfg, user_id, topic=body.topic, level=body.level, goals=body.goals, source_session_id=None
        )
    except Exception:
        await limits.refund(db, items)
        raise


async def get_job_status(db: AsyncClient, user_id: str, job_id: str) -> JobStatus:
    job = await jobs.get_job(db, user_id, job_id)  # 404 for a job that is not the caller's
    raw_progress = job.get("progress")
    raw: dict[str, Any] = raw_progress if isinstance(raw_progress, dict) else {}
    progress = JobProgress.model_validate({k: raw[k] for k in ("stage", "step", "total_steps", "message") if k in raw})
    course = _rows(
        await db.table("courses").select("id").eq("user_id", user_id).eq("job_id", job_id).limit(1).execute()
    )
    return JobStatus(
        id=str(job["id"]),
        kind=job["kind"],
        status=job["status"],
        progress=progress,
        error_code=job.get("error_code"),
        course_id=str(course[0]["id"]) if course else None,
    )


# ---- reading an activity (gating) ---------------------------------------------------------------------------
async def _activity(db: AsyncClient, user_id: str, course_id: str, activity_id: str) -> dict[str, Any]:
    rows = _rows(
        await db.table("course_activities")
        .select(_ACTIVITY_COLS)
        .eq("id", activity_id)
        .eq("course_id", course_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not rows:
        raise AppError(404, "not_found", "That activity was not found.")
    return rows[0]


async def _task_state(db: AsyncClient, user_id: str, activity_id: str) -> tuple[int, bool]:
    """Hint level and solution-viewed flag of a course task come from Agent 4 (SD7); (0, False) while it is absent."""
    try:
        from app.services.practice_tasks import course_task_state
    except (ImportError, AttributeError):
        return 0, False
    return await course_task_state(db, user_id, activity_id)


async def open_activity(db: AsyncClient, user_id: str, course_id: str, activity_id: str) -> ActivityView:
    act = await _activity(db, user_id, course_id, activity_id)
    try:
        await db.rpc(
            "open_course_activity_checked", {"p_user": user_id, "p_course": course_id, "p_activity": activity_id}
        ).execute()
    except APIError as exc:
        msg = _db_message(exc)
        if msg is None:
            raise
        raise _activity_error(msg) from exc

    done = bool(
        _rows(
            await db.table("activity_completions")
            .select("activity_id")
            .eq("user_id", user_id)
            .eq("activity_id", activity_id)
            .limit(1)
            .execute()
        )
    )
    view: dict[str, Any] = {
        "id": activity_id,
        "course_id": course_id,
        "type": act["type"],
        "title": act["title"],
        "required": bool(act["required"]),
        "completed": done,
        "reading": None,
        "coding": None,
        "quiz": None,
        "draft": None,
    }
    if act["type"] == "reading":
        rc = _rows(
            await db.table("reading_contents")
            .select("content")
            .eq("activity_id", activity_id)
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        view["reading"] = ReadingContent(markdown=str(rc[0]["content"]), scroll_position=None)
    elif act["type"] == "coding":
        view["coding"] = await _task_view(db, user_id, act)
        draft = _rows(
            await db.table("activity_drafts")
            .select("content")
            .eq("user_id", user_id)
            .eq("activity_id", activity_id)
            .limit(1)
            .execute()
        )
        view["draft"] = str(draft[0]["content"]) if draft else None
    else:
        view["quiz"] = await _quiz_view(db, user_id, act)
    return ActivityView(**view)


async def _task_view(db: AsyncClient, user_id: str, act: dict[str, Any]) -> TaskView:
    rows = _rows(
        await db.table("coding_task_defs")
        .select("language,statement,starter_code,visible_tests,difficulty")
        .eq("activity_id", act["id"])
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not rows:
        raise AppError(
            422, "validation_error", "This part of the course is still being generated.", reason="activity_not_ready"
        )
    d = rows[0]
    attempts = _rows(
        await db.table("assessment_attempts")
        .select("id")
        .eq("user_id", user_id)
        .eq("activity_id", act["id"])
        .eq("kind", "coding")
        .execute()
    )
    hint_level, viewed = await _task_state(db, user_id, str(act["id"]))
    visible = [
        VisibleTest(index=i, input=str(t["input"]), expected=str(t["expected"]))
        for i, t in enumerate(cast(list[dict[str, Any]], d["visible_tests"]))
    ]
    return TaskView(
        id=str(act["id"]),
        source="course",
        title=str(act["title"]),
        statement_md=str(d["statement"]),
        language=d["language"],
        supported_languages=[d["language"]],
        starter_code=str(d["starter_code"]),
        visible_tests=visible,
        difficulty=d.get("difficulty"),
        hint_level=hint_level,
        solution_viewed=viewed,
        submissions=len(attempts),
        expires_at=None,
    )


async def _quiz_view(db: AsyncClient, user_id: str, act: dict[str, Any]) -> QuizView:
    rows = _rows(
        await db.table("quiz_questions")
        .select("id,question,options,topic,difficulty,position")
        .eq("activity_id", act["id"])
        .eq("user_id", user_id)
        .order("position")
        .execute()
    )
    if not rows:
        raise AppError(
            422, "validation_error", "This part of the course is still being generated.", reason="activity_not_ready"
        )
    questions: list[QuizQuestionView] = []
    for q in rows:
        options = [QuizOptionView(id=OPTION_IDS[i], text=str(t)) for i, t in enumerate(cast(list[Any], q["options"]))]
        random.SystemRandom().shuffle(options)  # reshuffled on every open (SD7); ids keep their meaning
        questions.append(
            QuizQuestionView(
                id=str(q["id"]),
                prompt=str(q["question"]),
                options=options,
                topic=q.get("topic"),
                difficulty=q.get("difficulty"),
            )
        )
    return QuizView(
        id=str(act["id"]), title=str(act["title"]), questions=questions, started_at=datetime.now(UTC), expires_at=None
    )


# ---- completing an activity ---------------------------------------------------------------------------------
def _progress(data: dict[str, Any]) -> CourseProgress:
    keys = (
        "course_id",
        "status",
        "percent",
        "completed_required",
        "required_total",
        "current_activity_id",
        "next_activity_id",
        "completed_activity_ids",
    )
    return CourseProgress.model_validate({k: data[k] for k in keys})


async def complete_activity(
    db: AsyncClient, user_id: str, course_id: str, activity_id: str, attempt_id: str | None, key: UUID
) -> CourseProgress:
    """Verify and record a completion. Coding and quiz need a server-recorded passing attempt; a reading needs
    nothing but gating (its dwell and scroll rule is the client's, PRD 6.6.5). Idempotent."""
    act = await _activity(db, user_id, course_id, activity_id)
    try:
        res = await db.rpc(
            "complete_course_activity_checked", {"p_user": user_id, "p_activity": activity_id, "p_attempt": attempt_id}
        ).execute()
    except APIError as exc:
        msg = _db_message(exc)
        if msg is None:
            raise
        raise _activity_error(msg) from exc
    data = cast(dict[str, Any], res.data)
    if act["type"] == "reading":
        await _record_reading(db, user_id, course_id, act, key, created=bool(data.get("created")))
    return _progress(data)


async def _record_reading(
    db: AsyncClient, user_id: str, course_id: str, act: dict[str, Any], key: UUID, created: bool
) -> None:
    """One `reading_completed` event per reading. Written on the first completion, and again on a replay only if the
    first write was lost; the event key is the request's Idempotency-Key (TD 5.4)."""
    ref_key = f"reading:{act['id']}"
    if not created:
        seen = _rows(
            await db.table("learning_events")
            .select("id")
            .eq("user_id", user_id)
            .eq("ref_key", ref_key)
            .limit(1)
            .execute()
        )
        if seen:
            return
    module = _rows(
        await db.table("course_modules")
        .select("title")
        .eq("id", act["module_id"])
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    await events.record(
        db,
        user_id,
        type="reading_completed",
        ref_key=ref_key,
        idempotency_key=str(key),
        course_id=course_id,
        activity_id=str(act["id"]),
        payload={
            "title": act["title"],
            "topic": module[0]["title"] if module else None,
            "dwell_seconds": None,
            "course_id": course_id,
            "activity_id": str(act["id"]),
        },
    )


# ---- scoring a course quiz ------------------------------------------------------------------------------------
async def submit_quiz(
    db: AsyncClient,
    cfg: Settings,
    user_id: str,
    course_id: str,
    activity_id: str,
    body: SubmitCourseQuizRequest,
    key: UUID,
) -> QuizResult:
    """Score on the server with judge.score_quiz, store only what the learner selected, record one event, and return
    the result. The allowance `quiz_attempt` is charged once per key; a replay returns the first result for free."""
    from app import judge  # Agent 4's pure functions (Contract 5.4)

    act = await _activity(db, user_id, course_id, activity_id)
    if act["type"] != "quiz":
        raise AppError(422, "validation_error", "That activity is not a quiz.", reason="not_a_quiz")
    keys = cast(
        list[dict[str, Any]],
        (await db.rpc("course_quiz_keys", {"p_user": user_id, "p_activity": activity_id}).execute()).data or [],
    )
    if not keys:
        raise AppError(
            422, "validation_error", "This part of the course is still being generated.", reason="activity_not_ready"
        )
    qkeys = [
        judge.QuizKey(
            question_id=str(k["question_id"]),
            option_ids=list(OPTION_IDS),
            correct_option_id=OPTION_IDS[int(k["correct_option"])],
            topic=k.get("topic"),
            qtype=k.get("qtype"),
        )
        for k in keys
    ]
    score = judge.score_quiz(qkeys, dict(body.answers))  # 422 for an unknown question or option (QZ-10)
    selected = {k.question_id: body.answers.get(k.question_id) for k in qkeys}

    now = datetime.now(UTC)
    prior = _rows(
        await db.table("assessment_attempts")
        .select("id,activity_id,responses")
        .eq("user_id", user_id)
        .eq("idempotency_key", str(key))
        .limit(1)
        .execute()
    )
    charged: list[Any] = []
    if prior:
        if str(prior[0].get("activity_id")) != activity_id or (prior[0].get("responses") or {}) != selected:
            raise AppError(409, "idempotency_conflict", "That request key was already used for different answers.")
    else:
        charged = limits.build_items(cfg, user_id, "quiz_attempt", now)
        await limits.charge(db, cfg, charged, now)
    try:
        saved = await _save_attempt(db, user_id, course_id, activity_id, key, body, score, selected, now)
    except Exception:
        if charged:
            await limits.refund(db, charged)  # nothing was stored: no usable result (AI-7)
        raise
    if charged and not saved.get("created"):
        await limits.refund(db, charged)  # a concurrent twin stored it first: only one charge stands

    items_payload = [
        {
            "topic": k.get("topic"),
            "type": k.get("qtype"),
            "difficulty": k.get("difficulty"),
            "correct": bool(score.per_question.get(str(k["question_id"]))),
        }
        for k in keys
    ]
    main_topic = max(score.per_topic.items(), key=lambda kv: kv[1][1])[0] if score.per_topic else None
    recorded = await events.record(
        db,
        user_id,
        type="quiz_submitted",
        ref_key=f"course-quiz:{activity_id}",
        idempotency_key=str(key),
        course_id=course_id,
        activity_id=activity_id,
        payload={
            "percent": round(score.percent),
            "correct": score.correct,
            "total": score.total,
            "difficulty": None,
            "source": "course",
            "active_seconds": _active_seconds(body.started_at, now),
            "topic": main_topic,
            "per_topic": {t: [c, n] for t, (c, n) in score.per_topic.items()},
            "items": items_payload,
        },
    )

    by_id = {str(k["question_id"]): k for k in keys}
    result_items = [
        QuizResultItem(
            question_id=q.question_id,
            selected=selected[q.question_id],
            correct=bool(score.per_question.get(q.question_id)),
            correct_option_id=q.correct_option_id,
            explanation=str(by_id[q.question_id].get("explanation") or ""),
        )
        for q in qkeys
    ]
    return QuizResult(
        attempt_id=str(saved["attempt_id"]),
        total=score.total,
        correct=score.correct,
        incorrect=score.incorrect,
        unanswered=score.unanswered,
        percent=score.percent,
        items=result_items,
        points_awarded=recorded.points,
    )


def _active_seconds(started_at: datetime | None, now: datetime) -> int | None:
    if started_at is None:
        return None
    started = started_at if started_at.tzinfo else started_at.replace(tzinfo=UTC)
    return max(0, min(MAX_ACTIVE_SECONDS, int((now - started).total_seconds())))


async def _save_attempt(
    db: AsyncClient,
    user_id: str,
    course_id: str,
    activity_id: str,
    key: UUID,
    body: SubmitCourseQuizRequest,
    score: Any,
    selected: dict[str, str | None],
    now: datetime,
) -> dict[str, Any]:
    try:
        res = await db.rpc(
            "save_course_quiz_attempt",
            {
                "p_user": user_id,
                "p_course": course_id,
                "p_activity": activity_id,
                "p_key": str(key),
                "p_started_at": body.started_at.isoformat() if body.started_at else None,
                "p_total": score.total,
                "p_correct": score.correct,
                "p_score": round(score.percent, 2),
                "p_active_seconds": _active_seconds(body.started_at, now),
                "p_per_topic": {t: [c, n] for t, (c, n) in score.per_topic.items()},
                "p_per_type": {t: [c, n] for t, (c, n) in score.per_type.items()},
                "p_responses": selected,
            },
        ).execute()  # selections only: the correct option is never stored here
    except APIError as exc:
        msg = _db_message(exc)
        if msg is None:
            raise
        raise _activity_error(msg) from exc
    return cast(dict[str, Any], res.data)


# ---- drafts and deletion ----------------------------------------------------------------------------------
async def save_draft(db: AsyncClient, user_id: str, course_id: str, activity_id: str, body: SaveDraftRequest) -> None:
    act = await _activity(db, user_id, course_id, activity_id)
    if act["type"] != "coding":
        raise AppError(
            422, "validation_error", "Drafts are only kept for coding activities.", reason="not_a_coding_activity"
        )
    await (
        db.table("activity_drafts")
        .upsert(
            {
                "user_id": user_id,
                "activity_id": activity_id,
                "content": body.content,
                "updated_at": datetime.now(UTC).isoformat(),
            },
            on_conflict="user_id,activity_id",
        )
        .execute()
    )


async def delete_course(db: AsyncClient, user_id: str, course_id: str) -> None:
    """BR-8: the course, its progress and drafts go; events and attempts stay without the course link."""
    res = await db.rpc("delete_course", {"p_user": user_id, "p_course": course_id}).execute()
    if res.data is not True:
        raise AppError(404, "not_found", "That course was not found.")
