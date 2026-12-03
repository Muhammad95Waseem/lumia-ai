"""Run, Submit and quiz scoring: the handler pipeline of TD 4.2 for the Sandbox and the Quiz (Contract 4.1, 5.4).

Order in every function: authorise (404) -> validate (422) -> replay check -> charge (429) -> act -> refund on failure
-> record. Nothing here logs submitted code, only its hash (TD 4.8). Hidden tests, answer keys and the reference
solution are read here but no result model is built from them.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Awaitable
from datetime import UTC, datetime
from typing import Any, TypeVar, cast
from uuid import UUID, uuid4

from supabase import AsyncClient

from app import events, limits, sandbox
from app.config import Settings
from app.errors import AppError
from app.judge import HiddenTest, JudgeResult, QuizKey, QuizScore, TestOutcome, clean_text, judge_tests, score_quiz
from app.schemas.common import Verdict
from app.schemas.quiz import QuizResult, QuizResultItem, SubmitQuizRequest
from app.schemas.sandbox import MAX_SOURCE_BYTES, CaseResult, RunRequest, RunResult, SubmitRequest, SubmitResult
from app.services.practice_sessions import OPTION_IDS, Session, call_rpc, load_session, parse_time, touch
from app.services.practice_tasks import LoadedTask, TaskState, get_state, load_task

T = TypeVar("T")

MAX_CODE_ACTIVE_SECONDS = 1800  # idle time between two uses of a task is not working time (SD2 `active_seconds`)
QUIZ_SECONDS_PER_QUESTION = 120  # upper bound of working time per question (PRD QZ-11)
ACTUAL_OUTPUT_LIMIT = 4000
DIFFICULTY_ORDER = ("beginner", "intermediate", "advanced")
HIDDEN_MESSAGES: dict[Verdict, str] = {
    "wrong_answer": "Wrong answer on a hidden test.",
    "runtime_error": "Your program crashed on a hidden test.",
    "timeout": "Your program was too slow on a hidden test.",
    "memory_limit": "Your program used too much memory on a hidden test.",
    "output_limit": "Your program printed too much on a hidden test.",
    "environment_error": "A hidden test could not run in this environment.",
}


# ---- validation and hashing ------------------------------------------------------------------------------
def _invalid(field: str, message: str) -> AppError:
    return AppError(422, "validation_error", "The request is not valid.", fields=[{"field": field, "message": message}])


def idempotency_uuid(key: str) -> str:
    """The `Idempotency-Key` header must be a UUID (Contract 4.2)."""
    try:
        return str(UUID(key))
    except ValueError:
        raise _invalid("Idempotency-Key", "Must be a UUID.") from None


def check_source(task: LoadedTask, language: str, source: str) -> None:
    """Refuse before charging: a language the task does not use, empty code, or code over 100 KB (SBX-6, SBX-17)."""
    if language != task.language:
        raise AppError(422, "unsupported_language", "This task is written in a different language.")
    if not source.strip() or len(source.encode()) > MAX_SOURCE_BYTES:
        raise _invalid("source", "The source must not be empty and at most 100 KB.")


def request_hash(task_id: str, language: str, source: str) -> str:
    """Binds an idempotency key to one request: the same key with another body is a conflict (TD 5.4)."""
    return hashlib.sha256(f"{task_id}\n{language}\n{source}".encode()).hexdigest()


def answers_hash(quiz_id: str, answers: dict[str, str | None]) -> str:
    return hashlib.sha256(f"{quiz_id}\n{json.dumps(answers, sort_keys=True)}".encode()).hexdigest()


def _conflict() -> AppError:
    return AppError(409, "idempotency_conflict", "That request key was already used for a different request.")


async def _refunding(db: AsyncClient, items: list[limits.Item], work: Awaitable[T]) -> T:
    """Run `work`; if it fails, give the allowance back (PRD UL-10) and re-raise."""
    try:
        return await work
    except Exception:  # boundary: any failure means no usable result
        await limits.refund(db, items)
        raise


# ---- results ---------------------------------------------------------------------------------------------
def _case(test: HiddenTest, outcome: TestOutcome) -> CaseResult:
    """A visible test shows its data. A hidden one shows only a generic message: program error text could echo
    the hidden input, so none is passed on (SBX-4)."""
    if test.visible:
        actual = None if outcome.actual is None else clean_text(outcome.actual, ACTUAL_OUTPUT_LIMIT)
        return CaseResult(
            index=outcome.index,
            visible=True,
            verdict=outcome.verdict,
            time_ms=outcome.time_ms,
            input=test.input,
            expected=test.expected,
            actual=actual,
            message=outcome.stderr,
        )
    return CaseResult(
        index=outcome.index,
        visible=False,
        verdict=outcome.verdict,
        time_ms=outcome.time_ms,
        input=None,
        expected=None,
        actual=None,
        message=HIDDEN_MESSAGES.get(outcome.verdict),
    )


def _cases(tests: list[HiddenTest], judged: JudgeResult) -> list[CaseResult]:
    return [_case(tests[o.index], o) for o in judged.outcomes]


def reflection_prompt(verdict: Verdict, number: int) -> str | None:
    """Optional prompt shown with a result (SBX-24). Kept short and never a hint."""
    if verdict == "passed":
        return "In one sentence: what was the key idea that made your solution work?"
    if verdict == "environment_error":
        return None
    if number >= 3:
        return "What have you tried so far, and what do you think is still going wrong?"
    if verdict in ("compilation_error", "runtime_error"):
        return "Where do you think the error comes from? Read the message once more before changing anything."
    return "Which input would you try next to find the case your code gets wrong?"


def _active_seconds(last: datetime | None, now: datetime, cap: int) -> int:
    return 0 if last is None else max(0, min(int((now - last).total_seconds()), cap))


# ---- run ---------------------------------------------------------------------------------------------------
async def _run_visible(db: AsyncClient, cfg: Settings, user_id: str, task: LoadedTask, body: RunRequest) -> RunResult:
    visible = [t for t in task.tests if t.visible]
    harness = await sandbox.run_tests(
        db, cfg, user_id, language=body.language, source=body.source, inputs=[t.input for t in visible]
    )
    judged = judge_tests(visible, harness)
    return RunResult(
        verdict=judged.overall,
        passed=judged.passed,
        total=judged.total,
        compile_error=judged.compile_error,
        tests=_cases(visible, judged),
    )


async def run_task(db: AsyncClient, cfg: Settings, user_id: str, body: RunRequest) -> RunResult:
    """Run the three visible tests (SBX-5). Allowance `run`; a platform failure refunds it."""
    task = await load_task(db, user_id, body.task_id)
    check_source(task, body.language, body.source)
    items = await limits.charge(db, cfg, limits.build_items(cfg, user_id, "run", datetime.now(UTC)))
    result = await _refunding(db, items, _run_visible(db, cfg, user_id, task, body))
    if task.session_id:
        await touch(db, user_id, task.session_id)
    return result


# ---- submit ----------------------------------------------------------------------------------------------
def _coding_payload(
    task: LoadedTask, judged: JudgeResult, state: TaskState, language: str, number: int, active: int
) -> dict[str, Any]:
    """The `coding_submitted` payload with exactly the keys of SD2. Hint use is aggregate metadata only (SBX-23)."""
    visible_total = judged.visible_total
    return {
        "passed": judged.overall == "passed",
        "passed_tests": judged.passed,
        "total_tests": judged.total,
        "visible_passed": judged.visible_passed,
        "visible_total": visible_total,
        "hidden_passed": judged.passed - judged.visible_passed,
        "hidden_total": judged.total - visible_total,
        "language": language,
        "difficulty": task.difficulty,
        "topic": task.topic,
        "attempt_number": number,
        "active_seconds": active,
        "hint_level": state.hint_level,
        "solution_viewed": state.solution_viewed,
        "shortcut": state.hint_level == 4 or state.solution_viewed,
        "source": task.source,
    }


async def _record_events(
    db: AsyncClient, user_id: str, task: LoadedTask, key: str, payload: dict[str, Any], first_pass: bool
) -> int:
    """`coding_submitted` always, `coding_first_pass` on the first all-pass of the task. Returns the points."""
    ref_key = f"task:{task.session_id}" if task.session_id else f"course-code:{task.activity_id}"
    common: dict[str, Any] = {
        "ref_key": ref_key,
        "course_id": task.course_id,
        "activity_id": task.activity_id,
        "payload": payload,
    }
    submitted = await events.record(db, user_id, type="coding_submitted", idempotency_key=key, **common)
    points = submitted.points
    if first_pass:
        first_key = f"{key}:first_pass"
        first = await events.record(db, user_id, type="coding_first_pass", idempotency_key=first_key, **common)
        points += first.points
    return points


async def _stored(db: AsyncClient, user_id: str, key: str) -> dict[str, Any] | None:
    res = (
        await db.table("code_submissions")
        .select("request_hash,result")
        .eq("user_id", user_id)
        .eq("idempotency_key", key)
        .execute()
    )
    rows = cast(list[dict[str, Any]], res.data)
    return rows[0] if rows else None


def _replayed(stored: dict[str, Any], digest: str) -> SubmitResult:
    if stored["request_hash"] != digest:
        raise _conflict()
    return SubmitResult.model_validate(stored["result"])


async def _submit(
    db: AsyncClient, cfg: Settings, user_id: str, task: LoadedTask, body: SubmitRequest, key: str, digest: str
) -> tuple[SubmitResult, bool]:
    """Run all tests, judge, record the events, then store snapshot, attempt and result in one SQL function."""
    state = await get_state(db, user_id, task)
    number = state.submissions + 1
    harness = await sandbox.run_tests(
        db, cfg, user_id, language=body.language, source=body.source, inputs=[t.input for t in task.tests]
    )
    judged = judge_tests(task.tests, harness)
    now = datetime.now(UTC)
    active = _active_seconds(task.last_activity_at or state.updated_at, now, MAX_CODE_ACTIVE_SECONDS)
    payload = _coding_payload(task, judged, state, body.language, number, active)
    first_pass = judged.overall == "passed" and not state.first_passed
    points = await _record_events(db, user_id, task, key, payload, first_pass)
    attempt_id = str(uuid4())
    result = SubmitResult(
        verdict=judged.overall,
        passed=judged.passed,
        total=judged.total,
        compile_error=judged.compile_error,
        tests=_cases(task.tests, judged),
        attempt_id=attempt_id,
        submission_number=number,
        points_awarded=points,
        review_pending=True,
        reflection_prompt=reflection_prompt(judged.overall, number),
    )
    params: dict[str, Any] = {
        "p_user": user_id,
        "p_session": task.session_id,
        "p_activity": task.activity_id,
        "p_attempt": attempt_id,
        "p_number": number,
        "p_idempotency_key": key,
        "p_request_hash": digest,
        "p_language": body.language,
        "p_source": body.source,
        "p_source_hash": sandbox.source_hash(body.source),
        "p_total": judged.total,
        "p_correct": judged.passed,
        "p_passed": judged.overall == "passed",
        "p_active_seconds": active,
        "p_result": result.model_dump(),
    }
    data = await call_rpc(db, "record_code_submission", params)
    if data["created"]:
        return result, True
    return _replayed(data, digest), False  # a concurrent request with the same key stored first


async def submit_task(db: AsyncClient, cfg: Settings, user_id: str, body: SubmitRequest, key: str) -> SubmitResult:
    """Submit (SBX-7): all tests, an immutable snapshot, one attempt and its events, once per `Idempotency-Key`."""
    key = idempotency_uuid(key)
    task = await load_task(db, user_id, body.task_id)
    check_source(task, body.language, body.source)
    digest = request_hash(task.task_id, body.language, body.source)
    stored = await _stored(db, user_id, key)
    if stored is not None:  # a replay costs nothing: no allowance, no sandbox job, no second event
        return _replayed(stored, digest)
    items = await limits.charge(db, cfg, limits.build_items(cfg, user_id, "submit", datetime.now(UTC)))
    result, created = await _refunding(db, items, _submit(db, cfg, user_id, task, body, key, digest))
    if not created:
        await limits.refund(db, items)
    elif task.session_id:
        await touch(db, user_id, task.session_id)
    return result


# ---- quiz ------------------------------------------------------------------------------------------------
def quiz_keys(payload: dict[str, Any]) -> list[QuizKey]:
    return [
        QuizKey(str(q["id"]), list(OPTION_IDS), OPTION_IDS[int(q["correct_index"])], q.get("topic"), q.get("qtype"))
        for q in payload["questions"]
    ]


def _quiz_result(
    payload: dict[str, Any], answers: dict[str, str | None], score: QuizScore, attempt_id: str, points: int
) -> QuizResult:
    """Keys and explanations are released only here, per question, after submission (QZ-4)."""
    items = [
        QuizResultItem(
            question_id=str(q["id"]),
            selected=answers.get(str(q["id"])),
            correct=score.per_question[str(q["id"])],
            correct_option_id=OPTION_IDS[int(q["correct_index"])],
            explanation=str(q["explanation"]),
        )
        for q in payload["questions"]
    ]
    return QuizResult(
        attempt_id=attempt_id,
        total=score.total,
        correct=score.correct,
        incorrect=score.incorrect,
        unanswered=score.unanswered,
        percent=score.percent,
        items=items,
        points_awarded=points,
    )


def _typical_difficulty(difficulties: list[str]) -> str:
    """The most common difficulty; on a tie the harder one (a fixed rule, so the event never varies)."""
    return max(set(difficulties), key=lambda d: (difficulties.count(d), DIFFICULTY_ORDER.index(d)))


def _quiz_payload(payload: dict[str, Any], score: QuizScore, active: int) -> dict[str, Any]:
    """The `quiz_submitted` payload with exactly the keys of SD2."""
    difficulties = [str(q["difficulty"]) for q in payload["questions"]]
    return {
        "percent": round(score.percent),
        "correct": score.correct,
        "total": score.total,
        "difficulty": payload.get("difficulty") or _typical_difficulty(difficulties),
        "source": "standalone",
        "active_seconds": active,
        "topic": payload.get("topic"),
        "per_topic": {t: [c, n] for t, (c, n) in score.per_topic.items()},
        "items": [
            {
                "topic": q.get("topic"),
                "type": q.get("qtype"),
                "difficulty": q.get("difficulty"),
                "correct": score.per_question[str(q["id"])],
            }
            for q in payload["questions"]
        ],
    }


def _stored_quiz(prior: dict[str, Any], key: str, digest: str) -> QuizResult:
    """A quiz is final after its first submission. The same key must carry the same answers; a new key (for example
    a second tab) gets the stored result back."""
    if prior.get("idempotency_key") == key and prior.get("body_hash") != digest:
        raise _conflict()
    return QuizResult.model_validate(prior["result"])


async def _record_quiz(
    db: AsyncClient, user_id: str, session: Session, body: SubmitQuizRequest, score: QuizScore, key: str, digest: str
) -> tuple[QuizResult, bool]:
    now = datetime.now(UTC)
    started = parse_time(session.payload["started_at"])
    active = _active_seconds(started, now, QUIZ_SECONDS_PER_QUESTION * score.total)
    recorded = await events.record(
        db,
        user_id,
        type="quiz_submitted",
        ref_key=f"quiz:{session.id}",
        idempotency_key=key,
        payload=_quiz_payload(session.payload, score, active),
    )
    attempt_id = str(uuid4())
    result = _quiz_result(session.payload, body.answers, score, attempt_id, recorded.points)
    submitted = {
        "attempt_id": attempt_id,
        "idempotency_key": key,
        "body_hash": digest,
        "answers": body.answers,
        "result": result.model_dump(),
    }
    params: dict[str, Any] = {
        "p_user": user_id,
        "p_session": session.id,
        "p_attempt": attempt_id,
        "p_idempotency_key": key,
        "p_total": score.total,
        "p_correct": score.correct,
        "p_score": score.percent,
        "p_started_at": started.isoformat(),
        "p_active_seconds": active,
        "p_per_topic": {t: [c, n] for t, (c, n) in score.per_topic.items()},
        "p_per_type": {t: [c, n] for t, (c, n) in score.per_type.items()},
        "p_submitted": submitted,
    }
    data = await call_rpc(db, "record_standalone_attempt", params)
    if data["created"]:
        return result, True
    return _stored_quiz(cast(dict[str, Any], data["submitted"]), key, digest), False


async def submit_quiz(
    db: AsyncClient, cfg: Settings, user_id: str, quiz_id: str, body: SubmitQuizRequest, key: str
) -> QuizResult:
    """Score a standalone quiz once (QZ-9, QZ-10). Allowance `quiz_attempt`; a replay costs nothing."""
    key = idempotency_uuid(key)
    session = await load_session(db, user_id, quiz_id, "quiz")
    digest = answers_hash(quiz_id, body.answers)
    prior = session.payload.get("submitted")
    if isinstance(prior, dict):
        return _stored_quiz(prior, key, digest)
    score = score_quiz(quiz_keys(session.payload), body.answers)  # 422 for unknown ids, before any charge
    items = await limits.charge(db, cfg, limits.build_items(cfg, user_id, "quiz_attempt", datetime.now(UTC)))
    result, created = await _refunding(db, items, _record_quiz(db, user_id, session, body, score, key, digest))
    if not created:
        await limits.refund(db, items)
    return result
