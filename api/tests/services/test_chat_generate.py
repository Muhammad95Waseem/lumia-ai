"""POST /generate (PRD CHAT-12..17, SD3): per-mode charge and refund, parallel Code + Quiz, Course exclusive,
idempotent on client_message_id, a double-clicked Retry creates one resource, a retry regenerates only the missing mode."""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import uuid4

import pytest

from app.errors import AppError
from app.schemas.chat import ChatSession
from app.services import chat
from tests.services.chat_support import OTHER, SID, UID, Courses, Practice, gen_req, setup
from tests.services.fakes import ChatDB, FakeLimits, install_services


async def call(db: ChatDB, body: Any, user: str = UID) -> Any:
    return await chat.generate(db, None, None, user, SID, body)  # type: ignore[arg-type]


def names(lim: FakeLimits) -> list[list[str]]:
    return [[i["activity"] for i in items] for items in lim.charged]


async def test_generate_returns_one_card_per_mode_and_charges_each(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    practice = Practice()
    install_services(monkeypatch, practice=practice.module())
    res = await call(db, gen_req(["code", "quiz"], question_count=12, difficulty="advanced", language="java"))
    assert [c.kind for c in res.cards] == ["task", "quiz"] and res.errors == []
    assert {c.href for c in res.cards} == {"/sandbox", "/quiz"} and all(c.id and c.ref_id for c in res.cards)
    rows = db.tables["chat_messages"]
    assert [(m["role"], m["content"]) for m in rows][0] == ("user", "loops") and len(rows) == 2  # one short answer
    assert all(c.summary["message_id"] == rows[1]["id"] for c in res.cards)
    assert {tuple(n) for n in names(lim)} == {("quiz_gen", "gemini"), ("task_gen", "gemini")}  # no chat charge here
    assert practice.quiz_calls[0]["count"] == 12 and practice.quiz_calls[0]["difficulty"] == "advanced"
    assert practice.task_calls[0]["language"] == "java" and practice.task_calls[0]["source_session_id"] == SID


async def test_course_is_exclusive_and_modes_cannot_repeat(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    for modes in (["course", "code"], ["quiz", "quiz"]):
        with pytest.raises(AppError) as e:
            await call(db, gen_req(modes))
        assert e.value.status == 422 and e.value.code == "validation_error"
    assert lim.charged == [] and db.calls == []


async def test_a_foreign_session_is_a_404(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    with pytest.raises(AppError) as e:
        await call(db, gen_req(["quiz"]), user=OTHER)
    assert e.value.status == 404 and lim.charged == [] and db.calls == []


async def test_a_failing_mode_is_refunded_and_the_other_still_arrives(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    install_services(monkeypatch, practice=Practice(task_error=AppError(502, "ai_invalid_output", "bad task")).module())
    res = await call(db, gen_req(["code", "quiz"]))
    assert [c.kind for c in res.cards] == ["quiz"]
    assert res.errors == [{"mode": "code", "code": "ai_invalid_output", "message": "bad task"}]
    assert [[i["activity"] for i in items] for items in lim.refunded] == [["task_gen", "gemini"]]
    assert [r["kind"] for r in db.tables["chat_resources"]] == ["quiz"]  # no half-saved card


async def test_an_unexpected_error_is_an_internal_error_entry_and_is_refunded(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    install_services(monkeypatch, practice=Practice(quiz_error=RuntimeError("boom")).module())
    res = await call(db, gen_req(["quiz"]))
    assert res.cards == [] and res.errors[0]["code"] == "internal_error" and "boom" not in res.errors[0]["message"]
    assert len(lim.refunded) == 1 and db.tables["chat_resources"] == []


async def test_retry_regenerates_only_the_failed_mode_and_fixes_the_answer(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    cmid = uuid4()
    failing = Practice(quiz_error=AppError(503, "ai_unavailable", "down"))
    install_services(monkeypatch, practice=failing.module())
    first = await call(db, gen_req(["code", "quiz"], cmid=cmid))
    assert [c.kind for c in first.cards] == ["task"] and first.errors[0]["mode"] == "quiz"
    assert "could not be created" in db.tables["chat_messages"][1]["content"]

    working = Practice()
    install_services(monkeypatch, practice=working.module())
    second = await call(db, gen_req(["quiz"], cmid=cmid))  # Retry reuses the request id
    assert [c.kind for c in second.cards] == ["quiz"] and second.errors == []
    assert working.task_calls == [] and len(working.quiz_calls) == 1  # the task is not regenerated
    assert len([m for m in db.tables["chat_messages"] if m["role"] == "user"]) == 1  # no duplicate question
    answers = [m for m in db.tables["chat_messages"] if m["role"] == "assistant"]
    assert (
        len(answers) == 1
        and "could not" not in answers[0]["content"]
        and "coding task and quiz" in answers[0]["content"]
    )
    assert names(lim) == [
        ["task_gen", "gemini"],
        ["quiz_gen", "gemini"],
        ["quiz_gen", "gemini"],
    ]  # one extra quiz charge only
    assert len(lim.refunded) == 1


async def test_a_replay_returns_the_stored_cards_without_charging_or_generating(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db, lim, _ = setup(monkeypatch)
    practice = Practice()
    install_services(monkeypatch, practice=practice.module())
    body = gen_req(["quiz"])
    first = await call(db, body)
    again = await call(db, body)
    assert [c.id for c in again.cards] == [c.id for c in first.cards] and again.cards[0].ref_id == first.cards[0].ref_id
    assert len(practice.quiz_calls) == 1 and len(lim.charged) == 1


async def test_a_double_clicked_retry_creates_one_resource(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    practice = Practice(delay=0.02)
    install_services(monkeypatch, practice=practice.module())
    body = gen_req(["quiz"])
    results = await asyncio.gather(call(db, body), call(db, body), return_exceptions=True)
    ok = [r for r in results if not isinstance(r, BaseException)]
    dup = [r for r in results if isinstance(r, AppError)]
    assert len(ok) == 1 and len(dup) == 1 and dup[0].status == 409 and dup[0].code == "job_in_progress"
    assert len(practice.quiz_calls) == 1 and len(lim.charged) == 1 and len(db.tables["chat_resources"]) == 1
    assert "could not" not in db.tables["chat_messages"][1]["content"]  # the duplicate never overwrites the answer


async def test_when_every_mode_hits_a_limit_the_429_surfaces(monkeypatch: pytest.MonkeyPatch) -> None:
    limit = AppError(429, "limit_reached", "full", activity="quiz_gen", scope="user", resets_at="2026-11-29T00:00:00Z")
    db, lim, _ = setup(monkeypatch, lim=FakeLimits(fail=limit))
    practice = Practice()
    install_services(monkeypatch, practice=practice.module())
    with pytest.raises(AppError) as e:
        await call(db, gen_req(["code", "quiz"]))
    assert e.value.status == 429 and e.value.details["resets_at"]
    assert (
        practice.quiz_calls == [] and practice.task_calls == [] and db.tables["chat_resources"] == []
    )  # claims released


async def test_course_generation_goes_through_start_course_and_charges_course_gen(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db, lim, _ = setup(monkeypatch)
    courses = Courses()
    install_services(monkeypatch, courses=courses.module())
    res = await call(db, gen_req(["course"], topic="Rust", level="beginner", goals="systems work"))
    assert courses.calls == [
        {"user_id": UID, "topic": "Rust", "level": "beginner", "goals": "systems work", "source_session_id": SID}
    ]
    card = res.cards[0]
    assert (card.kind, card.ref_id, card.href) == ("course", "course-1", "/courses/course-1")
    assert names(lim) == [["course_gen", "gemini"]] and lim.charged[0][1]["n"] == 16


async def test_a_course_that_cannot_start_is_refunded(monkeypatch: pytest.MonkeyPatch) -> None:
    db, lim, _ = setup(monkeypatch)
    install_services(
        monkeypatch,
        courses=Courses(error=AppError(409, "job_in_progress", "Another course is being generated.")).module(),
    )
    with pytest.raises(AppError) as e:
        await call(db, gen_req(["course"], topic="Rust"))
    assert e.value.status == 409 and len(lim.refunded) == 1 and db.tables["chat_resources"] == []


# ---- sessions -------------------------------------------------------------------------------------
async def test_session_create_rename_delete(monkeypatch: pytest.MonkeyPatch) -> None:
    db, _, _ = setup(monkeypatch)
    renamed = await chat.rename_session(db, UID, SID, "  Loops practice ")  # type: ignore[arg-type]
    assert isinstance(renamed, ChatSession) and renamed.title == "Loops practice"
    with pytest.raises(AppError) as e:
        await chat.rename_session(db, OTHER, SID, "x")  # type: ignore[arg-type]
    assert e.value.status == 404
    with pytest.raises(AppError) as e2:
        await chat.delete_session(db, OTHER, SID)  # type: ignore[arg-type]
    assert e2.value.status == 404 and db.tables["chat_sessions"]
    await chat.delete_session(db, UID, SID)  # type: ignore[arg-type]
    assert db.tables["chat_sessions"] == []
    created = await chat.create_session(db, UID)  # type: ignore[arg-type]
    assert created.title == "New chat" and db.tables["chat_sessions"][0]["user_id"] == UID
