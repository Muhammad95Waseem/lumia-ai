"""Key secrecy (QZ-4, SBX-4, AI-5): no response, event, prompt, error or log line carries an answer key, a hidden test or
the reference solution, except SolutionView after confirmation (SBX-22). Acceptance item 2."""

import json
import typing
from contextlib import asynccontextmanager

import pytest

from app.ai_schemas.task import GenHint
from app.errors import AppError
from app.schemas.quiz import QuizOptionView, QuizQuestionView, QuizView, SubmitQuizRequest
from app.schemas.sandbox import (
    CaseResult,
    Hint,
    HintRequest,
    RunRequest,
    RunResult,
    SolutionRequest,
    SubmitRequest,
    SubmitResult,
    TaskView,
    VisibleTest,
)
from app.services import practice_feedback as pf
from app.services import practice_sessions as sessions
from app.services import practice_submit as ps
from app.services import practice_tasks as tasks
from tests.practice.fakes import (
    ACT,
    CFG,
    GOOD,
    KEY,
    OTHER,
    QUIZ,
    SECRETS,
    SESSION,
    USER,
    FakeEvents,
    FakeSandbox,
    FakeStreamAi,
    course_tables,
    harness,
    new_db,
    quiz_row,
    task_row,
)

CANARY = "LOG-CANARY-CODE"
FORBIDDEN_FIELDS = {
    "correct",
    "correct_index",
    "correct_option_id",
    "explanation",
    "reference_solution",
    "hidden_tests",
    "answer_key",
}
BROWSER_MODELS = (
    QuizView,
    QuizQuestionView,
    QuizOptionView,
    TaskView,
    VisibleTest,
    RunResult,
    CaseResult,
    SubmitResult,
    Hint,
)


def leaked(value) -> list[str]:
    text = json.dumps(value.model_dump() if hasattr(value, "model_dump") else value, default=str)
    return [s for s in SECRETS if s in text]


def test_no_browser_model_has_a_field_for_a_key_a_hidden_test_or_a_solution():
    for model in BROWSER_MODELS:
        names = set(typing.get_type_hints(model))
        assert not names & FORBIDDEN_FIELDS, f"{model.__name__} has {names & FORBIDDEN_FIELDS}"


def test_a_quiz_view_does_not_depend_on_the_answer_key():
    a, b = quiz_row(), quiz_row()
    for q in b["payload"]["questions"]:
        q["correct_index"] = (q["correct_index"] + 1) % 4
        q["explanation"] = "SOMETHING ELSE"
    view_a = sessions.quiz_view(sessions._session(a))
    view_b = sessions.quiz_view(sessions._session(b))
    assert view_a.questions == view_b.questions and not leaked(view_a)  # only key and explanation differ: same view


def test_a_quiz_view_of_a_submitted_quiz_still_holds_no_explanation_or_answer():
    submitted = {
        "attempt_id": "x",
        "answers": {"q1": "b"},
        "result": {"items": [{"explanation": "SECRET-EXPLANATION-1", "correct_option_id": "b"}]},
    }
    view = sessions.quiz_view(sessions._session(quiz_row(submitted=submitted)))
    dumped = view.model_dump_json()
    assert "SECRET-EXPLANATION" not in dumped and "answers" not in dumped and "correct" not in dumped


async def test_the_task_view_has_exactly_three_visible_tests_for_standalone_and_course_tasks():
    for tables, task_id in (({"ephemeral_sessions": [task_row()]}, SESSION), (course_tables(), ACT)):
        db = new_db({"ephemeral_sessions": [], **tables} if "ephemeral_sessions" not in tables else tables)
        task = await tasks.load_task(db, USER, task_id)
        view = tasks.task_view(task, await tasks.get_state(db, USER, task))
        assert len(view.visible_tests) == 3 and not leaked(view) and "reference" not in view.model_dump_json()
        assert repr(task).count("REF-SECRET") == 0 and not any(s in repr(task) for s in SECRETS)


@pytest.mark.parametrize("kind", ["standalone", "course"])
async def test_run_submit_hint_and_errors_never_carry_a_secret(monkeypatch, caplog, kind):
    crashing = harness(["x"] * 5, status="runtime_error", stderr="boom")
    for hidden in crashing["results"][3:]:  # only hidden tests echo hidden data, as a real crash on such an input could
        hidden["stderr"] = "ValueError: bad input 'HIDDEN-IN-1' expected HIDDEN-OUT-1"
    sbx, ev = FakeSandbox(harness(GOOD[:3]), crashing), FakeEvents()
    monkeypatch.setattr(ps.sandbox, "run_tests", sbx.run_tests)
    monkeypatch.setattr(ps.events, "record", ev.record)
    tables, task_id = (
        ({"ephemeral_sessions": [task_row()]}, SESSION) if kind == "standalone" else (course_tables(), ACT)
    )
    db = new_db(tables)
    source = f"print(1)  # {CANARY}\n"
    caplog.set_level("DEBUG")
    ran = await ps.run_task(db, CFG, USER, RunRequest(task_id=task_id, language="python", source=source))
    done = await ps.submit_task(db, CFG, USER, SubmitRequest(task_id=task_id, language="python", source=source), KEY)
    assert not leaked(ran) and not leaked(done)
    assert not any(s in json.dumps(c["payload"]) for c in ev.calls for s in SECRETS)  # events hold no secret
    stored = db.called("record_code_submission")[0]["p_result"]
    assert not leaked(stored)
    assert CANARY not in json.dumps(ev.calls) and CANARY not in json.dumps(stored)  # no code in events or results
    assert CANARY not in " ".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)  # nor in any log line


async def test_error_envelopes_for_foreign_and_missing_items_reveal_nothing(monkeypatch):
    db = new_db({"ephemeral_sessions": [task_row(user=OTHER), quiz_row(user=OTHER)]})
    for call in (
        lambda: ps.run_task(db, CFG, USER, RunRequest(task_id=SESSION, language="python", source="x")),
        lambda: ps.submit_quiz(db, CFG, USER, QUIZ, SubmitQuizRequest(answers={"q1": "a"}), KEY),
        lambda: pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=True)),
        lambda: pf.prepare_review(db, USER, SESSION),
    ):
        with pytest.raises(AppError) as e:
            await call()
        assert (e.value.status, e.value.code, e.value.details) == (404, "not_found", {})
        assert not leaked({"m": e.value.message, "d": e.value.details})


async def test_the_solution_appears_only_after_confirmation_and_nowhere_else():
    db = new_db({"ephemeral_sessions": [task_row()]})
    with pytest.raises(AppError):
        await pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=False))
    view = await pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=True))
    assert "REF-SECRET" in view.code and view.explanation and "HIDDEN" not in json.dumps(view.model_dump())


async def test_hint_and_review_prompts_never_contain_a_secret(monkeypatch):
    @asynccontextmanager
    async def open_slot(db, user_id):
        yield

    monkeypatch.setattr(pf, "gemini_slot", open_slot)
    sbx, ev = FakeSandbox(harness(["2", "4", "6", "x", "y"])), FakeEvents()
    monkeypatch.setattr(ps.sandbox, "run_tests", sbx.run_tests)
    monkeypatch.setattr(ps.events, "record", ev.record)
    db = new_db({"ephemeral_sessions": [task_row()]})
    done = await ps.submit_task(
        db, CFG, USER, SubmitRequest(task_id=SESSION, language="python", source="print(2)\n"), KEY
    )
    ai = FakeStreamAi(hints=[GenHint(text="Think about input.")])
    await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))
    prompts = [ai.json_calls[0]["prompt"], await pf.prepare_review(db, USER, done.attempt_id)]
    for prompt in prompts:
        assert not [s for s in SECRETS if s in prompt]
