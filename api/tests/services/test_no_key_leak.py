"""No answer key, explanation, hidden test or reference solution reaches a browser-readable place before it should
(PRD AI-4, CRS data rules). Sentinels are planted in the secret tables; every response model is serialised and searched."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest

from app.schemas.courses import GenerateCourseRequest, SaveDraftRequest, SubmitCourseQuizRequest
from app.services import courses as service
from tests.services.course_fakes import UID
from tests.services.test_courses_service import SEnv, answers_for

SENTINELS = ("EXPLANATION-SENTINEL", "HIDDEN-", "HIDDEN-OUT-", "REFERENCE-SOLUTION-SENTINEL")
SECRET_FIELD_NAMES = {
    "correct_option",
    "correct_index",
    "correct_option_id",
    "explanation",
    "hidden_tests",
    "reference_solution",
    "key",
    "answer_key",
    "secret",
}
SECRET_TABLES = {"quiz_question_keys", "coding_task_secrets"}


def field_names(value: Any) -> set[str]:
    """Every key of a (nested) JSON value."""
    if isinstance(value, dict):
        return set(value) | {n for v in value.values() for n in field_names(v)}
    if isinstance(value, list):
        return {n for v in value for n in field_names(v)}
    return set()


def assert_clean(model: Any, allow: set[str] = frozenset()) -> None:  # type: ignore[assignment]
    text = model.model_dump_json()
    banned = tuple(s for s in SENTINELS if not ("explanation" in allow and s.startswith("EXPLANATION")))
    assert not any(s in text for s in banned), f"a secret reached {type(model).__name__}"
    assert not (field_names(model.model_dump(mode="json")) & (SECRET_FIELD_NAMES - allow)), (
        f"a key field is in {type(model).__name__}"
    )


async def test_no_view_model_carries_a_key_or_a_hidden_test(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    env.allow_open()
    assert any(
        "SENTINEL" in str(r) for r in env.db.tables["coding_task_secrets"] + env.db.tables["quiz_question_keys"]
    )  # planted
    for kind in ("reading", "coding", "quiz"):
        view = await service.open_activity(env.db, UID, ids["course_id"], env.activity(ids, kind)["id"])  # type: ignore[arg-type]
        assert_clean(view)
        for part in (view.coding, view.quiz):
            if part is not None:
                assert_clean(part)
    assert env.db.tables_read().isdisjoint(SECRET_TABLES)  # the views never even query them


async def test_the_other_responses_are_clean_too(monkeypatch: pytest.MonkeyPatch) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    assert_clean(await service.get_job_status(env.db, UID, ids["job_id"]))  # type: ignore[arg-type]
    started = await service.generate_course(
        env.db,
        None,
        "22222222-2222-2222-2222-222222222222",  # type: ignore[arg-type]
        GenerateCourseRequest(topic="Other topic", level=None, goals=None),
    )
    assert_clean(started)
    env.progress()
    progress = await service.complete_activity(
        env.db, UID, ids["course_id"], env.activity(ids, "reading")["id"], None, uuid4()
    )  # type: ignore[arg-type]
    assert_clean(progress)
    await service.save_draft(
        env.db, UID, ids["course_id"], env.activity(ids, "coding")["id"], SaveDraftRequest(content="x")
    )  # type: ignore[arg-type]
    assert env.db.tables_read().isdisjoint(SECRET_TABLES)


async def test_the_quiz_result_shows_the_answers_only_after_a_submission_and_storage_never_does(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = SEnv(monkeypatch)
    ids = await env.ready()
    quiz = env.activity(ids, "quiz")
    assert_clean(await _open(env, ids, quiz))
    answers = answers_for(env, quiz["id"])
    result = await service.submit_quiz(
        env.db,
        None,
        UID,
        ids["course_id"],
        quiz["id"],  # type: ignore[arg-type]
        SubmitCourseQuizRequest(answers=answers),
        uuid4(),
    )
    assert_clean(result, allow={"correct_option_id", "explanation"})  # the result is where they belong
    assert any("EXPLANATION-SENTINEL" in i.explanation for i in result.items)
    stored = (
        str(env.db.tables["assessment_attempts"])
        + str(env.events.calls)
        + str(env.db.called("save_course_quiz_attempt"))
    )
    assert "EXPLANATION" not in stored and "correct_option" not in stored and "correct_index" not in stored
    assert env.db.tables_read().isdisjoint(SECRET_TABLES)  # keys come only through course_quiz_keys
    assert len(env.db.called("course_quiz_keys")) == 1


async def _open(env: SEnv, ids: dict[str, str], quiz: dict[str, Any]) -> Any:
    env.allow_open()
    return await service.open_activity(env.db, UID, ids["course_id"], quiz["id"])  # type: ignore[arg-type]
