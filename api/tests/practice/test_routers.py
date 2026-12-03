"""Router wiring: paths, thin handlers calling the services, review streaming, and active views (Contract 4.1)."""

import types
from contextlib import asynccontextmanager

import pytest

from app.ai_schemas.task import GenHint
from app.errors import AppError
from app.routers import quiz as quiz_router
from app.routers import sandbox as sandbox_router
from app.schemas.quiz import SubmitQuizRequest
from app.schemas.sandbox import HintRequest, ReviewRequest, RunRequest, SolutionRequest, SubmitRequest
from app.services import practice_feedback as pf
from app.services import practice_submit as ps
from tests.practice.fakes import (
    CFG,
    GOOD,
    KEY,
    QUIZ,
    SESSION,
    SOURCE,
    USER,
    FakeEvents,
    FakeSandbox,
    FakeStreamAi,
    harness,
    new_db,
    quiz_row,
    task_row,
)

USER_OBJ = types.SimpleNamespace(id=USER, email="learner@example.com")


def routes(router) -> set[tuple[str, str]]:
    return {(m, r.path) for r in router.routes for m in r.methods}


def test_sandbox_routes_have_full_paths_and_no_prefix():
    assert routes(sandbox_router.router) == {
        ("POST", "/api/v1/sandbox/run"),
        ("POST", "/api/v1/sandbox/submit"),
        ("POST", "/api/v1/sandbox/review"),
        ("POST", "/api/v1/sandbox/hint"),
        ("POST", "/api/v1/sandbox/solution"),
    }


def test_quiz_routes_have_full_paths_and_no_prefix():
    assert routes(quiz_router.router) == {
        ("GET", "/api/v1/quiz/active"),
        ("GET", "/api/v1/task/active"),
        ("POST", "/api/v1/quiz/{quiz_id}/submit"),
    }


@pytest.fixture
def wired(monkeypatch):
    sbx, ev = FakeSandbox(), FakeEvents()
    monkeypatch.setattr(ps.sandbox, "run_tests", sbx.run_tests)
    monkeypatch.setattr(ps.events, "record", ev.record)

    @asynccontextmanager
    async def open_slot(db, user_id):
        yield

    monkeypatch.setattr(pf, "gemini_slot", open_slot)
    return types.SimpleNamespace(sbx=sbx, ev=ev)


async def test_run_and_submit_handlers_call_the_services_with_the_authenticated_user(wired):
    wired.sbx.outcomes += [harness(GOOD[:3]), harness(GOOD)]
    db = new_db({"ephemeral_sessions": [task_row()]})
    ran = await sandbox_router.run(RunRequest(task_id=SESSION, language="python", source=SOURCE), USER_OBJ, db, CFG)
    assert (ran.verdict, ran.total) == ("passed", 3) and wired.sbx.calls[0]["user_id"] == USER
    done = await sandbox_router.submit(
        SubmitRequest(task_id=SESSION, language="python", source=SOURCE), USER_OBJ, db, CFG, KEY
    )
    assert (done.verdict, done.total, done.submission_number) == ("passed", 5, 1)
    assert wired.ev.calls[0]["user_id"] == USER and db.called("record_code_submission")[0]["p_user"] == USER


async def test_hint_and_solution_handlers(wired):
    db = new_db({"ephemeral_sessions": [task_row()]})
    ai = FakeStreamAi(hints=[GenHint(text="Think about doubling.")])
    hint = await sandbox_router.hint(HintRequest(task_id=SESSION, level=1), USER_OBJ, db, CFG, ai)
    assert (hint.level, hint.text) == (1, "Think about doubling.")
    solution = await sandbox_router.solution(SolutionRequest(task_id=SESSION, confirm=True), USER_OBJ, db)
    assert solution.language == "python" and "REF-SECRET" in solution.code


async def sse_events(response) -> list[str]:
    return [
        chunk.split("\n")[0].removeprefix("event: ")
        async for chunk in response.body_iterator
        if chunk.startswith("event:")
    ]


async def test_review_handler_checks_ownership_and_charges_before_streaming(wired):
    wired.sbx.outcomes.append(harness(GOOD))
    db = new_db({"ephemeral_sessions": [task_row()]})
    result = await sandbox_router.submit(
        SubmitRequest(task_id=SESSION, language="python", source=SOURCE), USER_OBJ, db, CFG, KEY
    )
    consumed = len(db.called("consume_quotas"))
    ai = FakeStreamAi(chunks=["Nice work."])
    response = await sandbox_router.review(ReviewRequest(attempt_id=result.attempt_id), USER_OBJ, db, CFG, ai)
    assert len(db.called("consume_quotas")) == consumed + 1  # the Gemini backstop, charged before the stream starts
    assert [i["activity"] for i in db.called("consume_quotas")[-1]["p_items"]] == ["gemini", "gemini"]
    assert await sse_events(response) == ["status", "token", "done"]
    with pytest.raises(AppError) as e:  # an unknown attempt is a 404 and charges nothing
        await sandbox_router.review(
            ReviewRequest(attempt_id="99999999-9999-9999-9999-999999999999"), USER_OBJ, db, CFG, ai
        )
    assert e.value.status == 404 and len(db.called("consume_quotas")) == consumed + 1


async def test_a_full_backstop_is_a_json_429_not_a_stream(wired):
    wired.sbx.outcomes.append(harness(GOOD))
    db = new_db({"ephemeral_sessions": [task_row()]})
    result = await sandbox_router.submit(
        SubmitRequest(task_id=SESSION, language="python", source=SOURCE), USER_OBJ, db, CFG, KEY
    )
    db.rpcs["consume_quotas"] = "gemini:p:2026-11-28"
    with pytest.raises(AppError) as e:
        await sandbox_router.review(ReviewRequest(attempt_id=result.attempt_id), USER_OBJ, db, CFG, FakeStreamAi())
    assert (e.value.status, e.value.code) == (429, "limit_reached")


async def test_active_quiz_returns_the_key_free_view_and_keeps_it_alive():
    db = new_db({"ephemeral_sessions": [quiz_row()]})
    before = db.tables["ephemeral_sessions"][0]["expires_at"]
    view = await quiz_router.active_quiz(USER_OBJ, db)
    assert view.id == QUIZ and len(view.questions) == 4 and view.title == "Mixed quiz"
    assert db.tables["ephemeral_sessions"][0]["expires_at"] > before


async def test_active_quiz_and_task_are_404_when_there_is_none():
    db = new_db({"ephemeral_sessions": []})
    for handler in (quiz_router.active_quiz, quiz_router.active_task):
        with pytest.raises(AppError) as e:
            await handler(USER_OBJ, db)
        assert (e.value.status, e.value.code) == (404, "not_found")


async def test_active_task_returns_the_view_with_its_state():
    state = {
        "user_id": USER,
        "session_id": SESSION,
        "hint_level": 2,
        "solution_viewed": True,
        "submissions": 3,
        "first_passed": False,
    }
    db = new_db({"ephemeral_sessions": [task_row()], "task_state": [state]})
    view = await quiz_router.active_task(USER_OBJ, db)
    assert (view.id, view.hint_level, view.solution_viewed, view.submissions) == (SESSION, 2, True, 3)
    assert len(view.visible_tests) == 3 and view.expires_at is not None


async def test_submit_quiz_handler_passes_the_key_through(monkeypatch):
    ev = FakeEvents()
    monkeypatch.setattr(ps.events, "record", ev.record)
    db = new_db({"ephemeral_sessions": [quiz_row()]})
    result = await quiz_router.submit_quiz(
        QUIZ, SubmitQuizRequest(answers={"q1": "b", "q2": None, "q3": None, "q4": None}), USER_OBJ, db, CFG, KEY
    )
    assert result.correct == 1 and ev.calls[0]["idempotency_key"] == KEY
