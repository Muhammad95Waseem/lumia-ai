"""Courses service (PRD CRS-1..CRS-20): starting, the job poll, gating errors, views, idempotent completion, progress
mapping, quiz scoring on the server, drafts and deletion. Ownership: another user's course is always a 404."""

from __future__ import annotations

import types
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from postgrest.exceptions import APIError

from app.errors import AppError
from app.schemas.courses import GenerateCourseRequest, SaveDraftRequest, SubmitCourseQuizRequest
from app.services import courses as service
from tests.services.course_fakes import OTHER, UID, FakeEvents, db_error, install_judge
from tests.services.fakes import install_services
from tests.services.test_course_steps import Env, ready_course

NOW = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)


class SEnv(Env):
    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        super().__init__(monkeypatch)
        self.events = FakeEvents()
        monkeypatch.setattr(service, "events", self.events)
        install_judge(monkeypatch)

    async def ready(self) -> dict[str, str]:
        ids = await self.start()
        await ready_course(self, ids)
        return ids

    def activity(self, ids: dict[str, str], type_: str, nth: int = 0) -> dict[str, Any]:
        return [a for a in self.db.acts(ids["course_id"]) if a["type"] == type_][nth]

    def allow_open(self) -> None:
        self.db.responses["open_course_activity_checked"] = lambda p: {
            "course_id": p["p_course"],
            "activity_id": p["p_activity"],
        }

    def progress(self, **over: Any) -> None:
        def reply(p: dict[str, Any]) -> dict[str, Any]:
            base = {
                "course_id": "c",
                "status": "in_progress",
                "percent": 14,
                "completed_required": 1,
                "required_total": 7,
                "current_activity_id": "a2",
                "next_activity_id": "a2",
                "completed_activity_ids": ["a1"],
                "created": True,
            }
            return {**base, **over}

        self.db.responses["complete_course_activity_checked"] = reply


# ---- starting a generation ------------------------------------------------------------------------------
async def test_start_creates_the_course_the_job_and_the_workflow_without_charging(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    res = await service.start_course(
        env.db,
        None,
        UID,
        topic="  Python basics ",
        level="Beginner",
        goals=None,  # type: ignore[arg-type]
        source_session_id="sess-1",
    )
    course = env.db.course(res.course_id)
    assert (course["title"], course["topic_key"], course["level_key"], course["source_session_id"]) == (
        "Python basics",
        "python basics",
        "beginner",
        "sess-1",
    )
    assert course["job_id"] == res.job_id and course["generation_state"] == "queued" and res.reused is False
    assert env.jobs.rows[res.job_id]["input"] == {
        "topic": "Python basics",
        "level": "Beginner",
        "goals": None,
        "use_cache": True,
        "course_id": res.course_id,
    }
    assert env.jobs.workflows == [
        ("course-generation", {"job_id": res.job_id, "user_id": UID, "course_id": res.course_id})
    ]
    assert env.lim.charged == []  # start_course never charges (Contract 5.6)


async def test_generate_charges_course_gen_and_the_backstop_then_refunds_a_refused_start(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    body = GenerateCourseRequest(topic="Rust", level=None, goals=None)
    res = await service.generate_course(env.db, None, UID, body)  # type: ignore[arg-type]
    assert (
        res.course_id
        and [i["activity"] for i in env.lim.charged[0]] == ["course_gen", "gemini"]
        and env.lim.charged[0][1]["n"] == 16
    )
    with pytest.raises(AppError) as e:
        await service.generate_course(env.db, None, UID, GenerateCourseRequest(topic="Go", level=None, goals=None))  # type: ignore[arg-type]
    assert e.value.status == 409 and e.value.code == "job_in_progress"
    assert len(env.lim.charged) == 2 and env.lim.refunded == [env.lim.charged[1]]  # the refused one is refunded


async def test_capacity_limits_are_429_without_a_reset_time(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    cfg = types.SimpleNamespace(max_courses_stored=1, max_courses_in_progress=3)
    first = await service.start_course(env.db, cfg, UID, topic="One", level=None, goals=None, source_session_id=None)  # type: ignore[arg-type]
    env.db.course(first.course_id)["generation_state"] = "ready"
    with pytest.raises(AppError) as e:
        await service.start_course(env.db, cfg, UID, topic="Two", level=None, goals=None, source_session_id=None)  # type: ignore[arg-type]
    assert (e.value.status, e.value.code, e.value.details["activity"]) == (429, "limit_reached", "courses_stored")
    assert "resets_at" not in e.value.details
    cfg2 = types.SimpleNamespace(max_courses_stored=10, max_courses_in_progress=1)
    env.db.tables["course_progress"].append({"user_id": UID, "course_id": first.course_id, "status": "in_progress"})
    with pytest.raises(AppError) as e2:
        await service.start_course(env.db, cfg2, UID, topic="Three", level=None, goals=None, source_session_id=None)  # type: ignore[arg-type]
    assert e2.value.details["activity"] == "courses_in_progress"


async def test_a_cached_outline_is_reported_as_reused_unless_goals_are_given(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    env.db.tables["course_outline_cache"].append({"topic_key": "python basics", "level_key": "beginner", "outline": {}})
    hit = await service.start_course(
        env.db, None, UID, topic="Python basics", level="beginner", goals=None, source_session_id=None
    )  # type: ignore[arg-type]
    assert hit.reused is True
    env.db.course(hit.course_id)["generation_state"] = "ready"
    miss = await service.start_course(
        env.db, None, UID, topic="Python basics", level="beginner", goals="a job", source_session_id=None
    )  # type: ignore[arg-type]
    assert miss.reused is False and env.jobs.rows[miss.job_id]["input"]["use_cache"] is False


async def test_when_the_workflow_cannot_start_the_course_fails_and_the_retry_resumes_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    env.jobs.workflow_error = RuntimeError("web is down")
    with pytest.raises(AppError) as e:
        await service.start_course(env.db, None, UID, topic="Python", level=None, goals=None, source_session_id=None)  # type: ignore[arg-type]
    assert e.value.status == 500 and "web is down" not in e.value.message
    course = env.db.tables["courses"][0]
    assert course["generation_state"] == "failed" and course["error_code"] == "internal_error"
    assert [j["status"] for j in env.jobs.rows.values()] == ["failed"]
    env.jobs.workflow_error = None
    again = await service.start_course(
        env.db, None, UID, topic="Python", level=None, goals=None, source_session_id=None
    )  # type: ignore[arg-type]
    assert again.course_id == course["id"] and again.reused is True and len(env.db.tables["courses"]) == 1


async def test_the_job_poll_returns_progress_and_the_course_and_never_the_slot(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.start()
    await env.jobs.update_progress(
        env.db,
        ids["job_id"],
        status="running",
        progress={"stage": "outline", "step": 1, "total_steps": 8, "message": "Designing", "slot": "secret-slot"},
    )
    job = await service.get_job_status(env.db, UID, ids["job_id"])  # type: ignore[arg-type]
    assert (job.status, job.course_id, job.progress.stage, job.progress.step, job.progress.total_steps) == (
        "running",
        ids["course_id"],
        "outline",
        1,
        8,
    )
    assert "secret-slot" not in job.model_dump_json()
    with pytest.raises(AppError) as e:
        await service.get_job_status(env.db, OTHER, ids["job_id"])  # type: ignore[arg-type]
    assert e.value.status == 404


# ---- opening: gating, ownership, views -------------------------------------------------------------------
async def test_a_locked_activity_is_a_422_with_the_reason_and_the_blocker(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.db.responses["open_course_activity_checked"] = db_error("activity_locked:Variables")
    quiz = env.activity(ids, "quiz")
    with pytest.raises(AppError) as e:
        await service.open_activity(env.db, UID, ids["course_id"], quiz["id"])  # type: ignore[arg-type]
    assert (e.value.status, e.value.code) == (422, "validation_error")
    assert (
        e.value.details["reason"] == "activity_locked"
        and e.value.details["blocked_by"] == "Variables"
        and "Variables" in e.value.message
    )


@pytest.mark.parametrize(
    "message,status,reason", [("activity_not_ready", 422, "activity_not_ready"), ("activity_not_found", 404, None)]
)
async def test_other_gating_errors_are_mapped(
    monkeypatch: pytest.MonkeyPatch, message: str, status: int, reason: str | None
) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.db.responses["open_course_activity_checked"] = db_error(message)
    with pytest.raises(AppError) as e:
        await service.open_activity(env.db, UID, ids["course_id"], env.activity(ids, "reading")["id"])  # type: ignore[arg-type]
    assert e.value.status == status and e.value.details.get("reason") == reason


async def test_an_unexpected_database_error_is_not_swallowed(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.db.responses["open_course_activity_checked"] = APIError(
        {"message": "boom", "code": "XX000", "details": None, "hint": None}
    )
    with pytest.raises(APIError):
        await service.open_activity(env.db, UID, ids["course_id"], env.activity(ids, "reading")["id"])  # type: ignore[arg-type]


async def test_another_users_course_is_a_404_before_anything_runs(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    reading = env.activity(ids, "reading")["id"]
    for call in (
        service.open_activity(env.db, OTHER, ids["course_id"], reading),  # type: ignore[arg-type]
        service.complete_activity(env.db, OTHER, ids["course_id"], reading, None, uuid4()),  # type: ignore[arg-type]
        service.save_draft(
            env.db, OTHER, ids["course_id"], env.activity(ids, "coding")["id"], SaveDraftRequest(content="x")
        ),  # type: ignore[arg-type]
        service.submit_quiz(
            env.db,
            None,
            OTHER,
            ids["course_id"],
            env.activity(ids, "quiz")["id"],  # type: ignore[arg-type]
            SubmitCourseQuizRequest(answers={}),
            uuid4(),
        ),
    ):
        with pytest.raises(AppError) as e:
            await call
        assert e.value.status == 404
    with pytest.raises(AppError) as e2:  # a real activity under the wrong course id
        await service.open_activity(env.db, UID, str(uuid4()), reading)  # type: ignore[arg-type]
    assert e2.value.status == 404
    assert (
        env.db.called("open_course_activity_checked") == [] and env.db.called("complete_course_activity_checked") == []
    )
    with pytest.raises(AppError) as e3:
        await service.delete_course(env.db, OTHER, ids["course_id"])  # type: ignore[arg-type]
    assert e3.value.status == 404 and env.db.tables["courses"]


async def test_the_three_views(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.allow_open()
    reading = await service.open_activity(env.db, UID, ids["course_id"], env.activity(ids, "reading")["id"])  # type: ignore[arg-type]
    assert (
        reading.type == "reading" and reading.reading is not None and reading.reading.markdown.startswith("# Reading")
    )
    assert (reading.coding, reading.quiz, reading.draft, reading.completed, reading.required) == (
        None,
        None,
        None,
        False,
        True,
    )

    task = env.activity(ids, "coding")
    await service.save_draft(env.db, UID, ids["course_id"], task["id"], SaveDraftRequest(content="print(1)"))  # type: ignore[arg-type]
    coding = await service.open_activity(env.db, UID, ids["course_id"], task["id"])  # type: ignore[arg-type]
    t = coding.coding
    assert t is not None and (t.source, t.id, t.language, t.supported_languages, t.difficulty) == (
        "course",
        task["id"],
        "python",
        ["python"],
        "beginner",
    )
    assert [v.index for v in t.visible_tests] == [0, 1, 2] and (
        t.hint_level,
        t.solution_viewed,
        t.submissions,
        t.expires_at,
    ) == (0, False, 0, None)
    assert coding.draft == "print(1)"

    install_services(monkeypatch, practice_tasks={"course_task_state": _state(3, True)})
    again = await service.open_activity(env.db, UID, ids["course_id"], task["id"])  # type: ignore[arg-type]
    assert again.coding is not None and (again.coding.hint_level, again.coding.solution_viewed) == (3, True)

    quiz = await service.open_activity(env.db, UID, ids["course_id"], env.activity(ids, "quiz")["id"])  # type: ignore[arg-type]
    assert quiz.quiz is not None and len(quiz.quiz.questions) == 8 and quiz.quiz.expires_at is None


def _state(level: int, viewed: bool) -> Any:
    async def course_task_state(_db: Any, _uid: str, _activity: str) -> tuple[int, bool]:
        return level, viewed

    return course_task_state


async def test_quiz_options_are_reshuffled_on_every_open_but_ids_keep_their_meaning(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.allow_open()
    quiz = env.activity(ids, "quiz")
    stored = {q["id"]: q["options"] for q in env.db.tables["quiz_questions"]}
    orders: set[tuple[str, ...]] = set()
    for _ in range(12):
        view = await service.open_activity(env.db, UID, ids["course_id"], quiz["id"])  # type: ignore[arg-type]
        first = view.quiz.questions[0]  # type: ignore[union-attr]
        assert {o.id for o in first.options} == {"a", "b", "c", "d"}
        assert all(stored[first.id]["abcd".index(o.id)] == o.text for o in first.options)
        orders.add(tuple(o.id for o in first.options))
    assert len(orders) > 1


# ---- completing --------------------------------------------------------------------------------------------
async def test_completing_a_reading_returns_progress_and_records_one_event(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.progress()
    reading = env.activity(ids, "reading")
    key = uuid4()
    p = await service.complete_activity(env.db, UID, ids["course_id"], reading["id"], None, key)  # type: ignore[arg-type]
    assert (p.percent, p.completed_required, p.required_total, p.next_activity_id, p.completed_activity_ids) == (
        14,
        1,
        7,
        "a2",
        ["a1"],
    )
    call = env.events.calls[0]
    assert (call["type"], call["ref_key"], call["idempotency_key"], call["course_id"], call["activity_id"]) == (
        "reading_completed",
        f"reading:{reading['id']}",
        str(key),
        ids["course_id"],
        reading["id"],
    )
    assert call["payload"] == {
        "title": reading["title"],
        "topic": "Basics",
        "dwell_seconds": None,
        "course_id": ids["course_id"],
        "activity_id": reading["id"],
    }
    assert env.db.called("complete_course_activity_checked")[0]["p_attempt"] is None


async def test_a_repeated_completion_adds_no_second_event_unless_the_first_was_lost(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    reading = env.activity(ids, "reading")
    env.progress()
    await service.complete_activity(env.db, UID, ids["course_id"], reading["id"], None, uuid4())  # type: ignore[arg-type]
    env.progress(created=False)  # the second click, a new key
    again = await service.complete_activity(env.db, UID, ids["course_id"], reading["id"], None, uuid4())  # type: ignore[arg-type]
    assert again.percent == 14 and len(env.events.calls) == 1  # progress is not inflated either
    env.db.tables["learning_events"].clear()  # the first write was lost
    await service.complete_activity(env.db, UID, ids["course_id"], reading["id"], None, uuid4())  # type: ignore[arg-type]
    assert len(env.events.calls) == 2


async def test_coding_and_quiz_completions_record_no_event_and_pass_the_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.progress()
    attempt = str(uuid4())
    for kind in ("coding", "quiz"):
        await service.complete_activity(env.db, UID, ids["course_id"], env.activity(ids, kind)["id"], attempt, uuid4())  # type: ignore[arg-type]
    assert env.events.calls == [] and [c["p_attempt"] for c in env.db.called("complete_course_activity_checked")] == [
        attempt,
        attempt,
    ]


@pytest.mark.parametrize(
    "message,reason",
    [
        ("attempt_required", "attempt_required"),
        ("attempt_invalid", "attempt_invalid"),
        ("attempt_not_passing", "attempt_not_passing"),
        ("activity_not_ready", "activity_not_ready"),
        ("activity_locked:Loops", "activity_locked"),
    ],
)
async def test_completion_refusals_are_422(monkeypatch: pytest.MonkeyPatch, message: str, reason: str) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.db.responses["complete_course_activity_checked"] = db_error(message)
    with pytest.raises(AppError) as e:
        await service.complete_activity(env.db, UID, ids["course_id"], env.activity(ids, "coding")["id"], None, uuid4())  # type: ignore[arg-type]
    assert (e.value.status, e.value.code, e.value.details["reason"]) == (
        422,
        "validation_error",
        reason,
    ) and env.events.calls == []


# ---- the course quiz -----------------------------------------------------------------------------------------
def answers_for(env: SEnv, activity_id: str, wrong: int = 1, skipped: int = 1) -> dict[str, str | None]:
    keys = env.db._course_quiz_keys({"p_user": UID, "p_activity": activity_id})
    out: dict[str, str | None] = {}
    for i, k in enumerate(keys):
        right = "abcd"[k["correct_option"]]
        out[k["question_id"]] = (
            None if i < skipped else ("abcd"[(k["correct_option"] + 1) % 4] if i < skipped + wrong else right)
        )
    return out


async def submit(env: SEnv, ids: dict[str, str], answers: dict[str, str | None], key: Any, started: bool = True) -> Any:
    quiz = env.activity(ids, "quiz")
    body = SubmitCourseQuizRequest(
        answers=answers, started_at=datetime.now(UTC) - timedelta(minutes=5) if started else None
    )
    return await service.submit_quiz(env.db, None, UID, ids["course_id"], quiz["id"], body, key)  # type: ignore[arg-type]


async def test_a_course_quiz_is_scored_on_the_server_and_stores_only_the_selections(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    quiz = env.activity(ids, "quiz")
    answers = answers_for(env, quiz["id"])
    res = await submit(env, ids, answers, uuid4())
    assert (res.total, res.correct, res.incorrect, res.unanswered, res.percent, res.points_awarded) == (
        8,
        6,
        1,
        1,
        75.0,
        2,
    )
    assert len(res.items) == 8 and all(
        i.explanation.startswith("EXPLANATION-SENTINEL") for i in res.items
    )  # shown only after submitting
    assert [i.selected for i in res.items][0] is None and sum(i.correct for i in res.items) == 6
    stored = env.db.tables["assessment_attempts"][0]
    assert stored["responses"] == answers and "EXPLANATION" not in str(stored)  # owner-readable: no key, no explanation
    assert [i["activity"] for i in env.lim.charged[0]] == ["quiz_attempt"] and len(env.lim.charged) == 1
    payload = env.events.calls[0]["payload"]
    assert (payload["percent"], payload["correct"], payload["total"], payload["source"], payload["difficulty"]) == (
        75,
        6,
        8,
        "course",
        None,
    )
    assert (
        payload["per_topic"] == {"loops": [6, 8]}
        and payload["topic"] == "loops"
        and 300 <= payload["active_seconds"] <= 310
    )
    assert len(payload["items"]) == 8 and set(payload["items"][0]) == {"topic", "type", "difficulty", "correct"}
    assert env.events.calls[0]["ref_key"] == f"course-quiz:{quiz['id']}" and not env.events.calls[0]["payload"].get(
        "explanation"
    )


async def test_a_replayed_submit_returns_the_same_attempt_and_charges_once(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    answers = answers_for(env, env.activity(ids, "quiz")["id"])
    key = uuid4()
    first = await submit(env, ids, answers, key)
    again = await submit(env, ids, answers, key)
    assert again.attempt_id == first.attempt_id and again.correct == first.correct and again.percent == first.percent
    assert len(env.lim.charged) == 1 and len(env.db.tables["assessment_attempts"]) == 1 and len(env.events.calls) == 1


async def test_the_same_key_with_different_answers_is_a_409(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    answers = answers_for(env, env.activity(ids, "quiz")["id"])
    key = uuid4()
    await submit(env, ids, answers, key)
    other = {k: "d" for k in answers}
    with pytest.raises(AppError) as e:
        await submit(env, ids, other, key)
    assert (e.value.status, e.value.code) == (409, "idempotency_conflict") and len(env.lim.charged) == 1


async def test_unknown_answers_are_refused_before_anything_is_charged(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    with pytest.raises(AppError) as e:
        await submit(env, ids, {"not-a-question": "a"}, uuid4())
    assert e.value.status == 422 and env.lim.charged == [] and env.db.tables["assessment_attempts"] == []


async def test_a_failed_save_is_refunded(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.db.responses["save_course_quiz_attempt"] = RuntimeError("database is down")
    with pytest.raises(RuntimeError):
        await submit(env, ids, answers_for(env, env.activity(ids, "quiz")["id"]), uuid4())
    assert env.lim.refunded == env.lim.charged and len(env.lim.refunded) == 1 and env.events.calls == []


async def test_locked_or_not_ready_quizzes_cannot_be_submitted(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.db.responses["save_course_quiz_attempt"] = db_error("activity_locked:Variables")
    with pytest.raises(AppError) as e:
        await submit(env, ids, answers_for(env, env.activity(ids, "quiz")["id"]), uuid4())
    assert e.value.details["reason"] == "activity_locked" and len(env.lim.refunded) == 1
    with pytest.raises(AppError) as e2:  # a coding activity is not a quiz
        await service.submit_quiz(
            env.db,
            None,
            UID,
            ids["course_id"],
            env.activity(ids, "coding")["id"],  # type: ignore[arg-type]
            SubmitCourseQuizRequest(answers={}),
            uuid4(),
        )
    assert e2.value.details["reason"] == "not_a_quiz"


# ---- drafts and deletion -----------------------------------------------------------------------------------
async def test_drafts_are_for_coding_activities_only(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    task = env.activity(ids, "coding")["id"]
    await service.save_draft(env.db, UID, ids["course_id"], task, SaveDraftRequest(content="v1"))  # type: ignore[arg-type]
    await service.save_draft(env.db, UID, ids["course_id"], task, SaveDraftRequest(content="v2"))  # type: ignore[arg-type]
    assert [d["content"] for d in env.db.tables["activity_drafts"]] == ["v2"]  # one draft per activity
    for kind in ("reading", "quiz"):
        with pytest.raises(AppError) as e:
            await service.save_draft(
                env.db, UID, ids["course_id"], env.activity(ids, kind)["id"], SaveDraftRequest(content="x")
            )  # type: ignore[arg-type]
        assert e.value.status == 422 and e.value.code == "validation_error"


async def test_deleting_a_course(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    await service.delete_course(env.db, UID, ids["course_id"])  # type: ignore[arg-type]
    assert env.db.tables["courses"] == [] and env.db.called("delete_course")[0] == {
        "p_user": UID,
        "p_course": ids["course_id"],
    }
    with pytest.raises(AppError) as e:
        await service.delete_course(env.db, UID, ids["course_id"])  # type: ignore[arg-type]
    assert e.value.status == 404
