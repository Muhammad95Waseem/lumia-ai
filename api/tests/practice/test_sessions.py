"""Ephemeral sessions: load, expiry, touch, replacement, SQL error mapping, key-free quiz view (PRD EPH-1..EPH-7)."""

from datetime import UTC, datetime, timedelta

import pytest

from app.errors import AppError
from app.services import practice_sessions as ps
from tests.practice.conftest import PracticeDB

USER = "00000000-0000-0000-0000-0000000000a1"
OTHER = "00000000-0000-0000-0000-0000000000b2"
S1 = "11111111-1111-1111-1111-111111111111"


def row(session_id=S1, *, kind="task", status="active", user=USER, payload=None, expires_in=3600) -> dict:
    now = datetime.now(UTC)
    return {
        "id": session_id,
        "user_id": user,
        "kind": kind,
        "status": status,
        "payload": {"title": "T"} if payload is None else payload,
        "expires_at": (now + timedelta(seconds=expires_in)).isoformat(),
        "created_at": now.isoformat(),
        "last_activity_at": now.isoformat(),
    }


def db_with(*rows: dict) -> PracticeDB:
    return PracticeDB(tables={"ephemeral_sessions": list(rows)})


async def test_the_live_session_is_loaded():
    s = await ps.load_active(db_with(row()), USER, "task")
    assert s.id == S1 and s.kind == "task" and s.payload == {"title": "T"} and s.expires_at > datetime.now(UTC)


async def test_no_session_is_a_plain_404():
    with pytest.raises(AppError) as e:
        await ps.load_active(db_with(), USER, "quiz")
    assert (e.value.status, e.value.code, e.value.details) == (404, "not_found", {})


async def test_only_the_callers_own_session_of_that_kind_is_loaded():
    db = db_with(row(user=OTHER), row("22222222-2222-2222-2222-222222222222", kind="quiz"))
    with pytest.raises(AppError) as e:
        await ps.load_active(db, USER, "task")
    assert e.value.status == 404


async def test_an_overdue_session_is_expired_and_its_payload_dropped():
    db = db_with(row(expires_in=-5, payload={"questions": ["secret"]}))
    with pytest.raises(AppError) as e:
        await ps.load_active(db, USER, "task")
    assert (e.value.status, e.value.details) == (404, {"reason": "expired"})
    stored = db.tables["ephemeral_sessions"][0]
    assert stored["status"] == "expired" and stored["payload"] == {}


async def test_a_foreign_or_unknown_id_is_a_plain_404_with_no_reason():
    db = db_with(row(user=OTHER, status="replaced"))  # someone else's replaced session must not leak its state
    for session_id in (S1, "33333333-3333-3333-3333-333333333333"):
        with pytest.raises(AppError) as e:
            await ps.load_session(db, USER, session_id, "task")
        assert (e.value.status, e.value.code, e.value.details) == (404, "not_found", {})


async def test_the_callers_own_replaced_and_expired_sessions_say_why():
    for status in ("replaced", "expired"):
        with pytest.raises(AppError) as e:
            await ps.load_session(db_with(row(status=status)), USER, S1, "task")
        assert (e.value.status, e.value.details) == (404, {"reason": status})
    with pytest.raises(AppError) as e:
        await ps.load_session(db_with(row(expires_in=-1)), USER, S1, "task")
    assert e.value.details == {"reason": "expired"}


async def test_a_session_of_the_wrong_kind_is_not_found():
    with pytest.raises(AppError) as e:
        await ps.load_session(db_with(row(kind="quiz")), USER, S1, "task")
    assert e.value.details == {}


async def test_an_id_that_is_not_a_uuid_never_reaches_the_database():
    db = db_with(row())
    for bad in ("", "abc", "../../x", "1; drop table"):
        with pytest.raises(AppError) as e:
            await ps.load_session(db, USER, bad, "task")
        assert e.value.status == 404
    assert db.calls == []


async def test_touch_keeps_the_session_alive_for_24_hours():
    db = db_with(row(expires_in=60))
    await ps.touch(db, USER, S1)
    stored = db.tables["ephemeral_sessions"][0]
    left = ps.parse_time(stored["expires_at"]) - datetime.now(UTC)
    assert timedelta(hours=23, minutes=59) < left <= timedelta(hours=24)
    assert datetime.now(UTC) - ps.parse_time(stored["last_activity_at"]) < timedelta(seconds=5)


async def test_touch_never_revives_a_replaced_session_or_one_of_another_user():
    db = db_with(
        row(status="replaced", expires_in=60), row("44444444-4444-4444-4444-444444444444", user=OTHER, expires_in=60)
    )
    await ps.touch(db, USER, S1)
    await ps.touch(db, USER, "44444444-4444-4444-4444-444444444444")
    assert all(
        ps.parse_time(r["expires_at"]) - datetime.now(UTC) < timedelta(hours=2) for r in db.tables["ephemeral_sessions"]
    )


async def test_replace_session_is_one_database_call_with_a_24_hour_expiry():
    db = PracticeDB({"replace_ephemeral_session": "new-id"})
    assert await ps.replace_session(db, USER, "quiz", {"title": "Q"}) == "new-id"
    assert db.calls == [
        (
            "replace_ephemeral_session",
            {"p_user": USER, "p_kind": "quiz", "p_payload": {"title": "Q"}, "p_ttl_seconds": 86400},
        )
    ]


async def test_sql_error_markers_become_api_errors():
    expected = {
        "session_not_active": (404, "not_found"),
        "activity_not_found": (404, "not_found"),
        "number_conflict": (409, "job_in_progress"),
        "idempotency_key_used": (409, "idempotency_conflict"),
        "hint_skip": (422, "validation_error"),
    }
    for marker, (status, code) in expected.items():

        def boom(params, marker=marker):
            raise Exception(f'{{"message": "{marker}", "code": "P0001"}}')

        with pytest.raises(AppError) as e:
            await ps.call_rpc(PracticeDB({"f": boom}), "f", {})
        assert (e.value.status, e.value.code) == (status, code)
        assert marker not in e.value.message  # the SQL marker itself never reaches the client


async def test_an_unknown_database_error_is_not_swallowed():
    def boom(params):
        raise RuntimeError("connection lost")

    with pytest.raises(RuntimeError):
        await ps.call_rpc(PracticeDB({"f": boom}), "f", {})
    assert await ps.call_rpc(PracticeDB({"f": {"ok": True}}), "f", {}) == {"ok": True}


def quiz_session() -> ps.Session:
    payload = {
        "title": "Loops",
        "started_at": "2026-11-28T10:00:00+00:00",
        "questions": [
            {
                "id": "q1",
                "prompt": "What?",
                "options": ["red", "green", "blue", "pink"],
                "correct_index": 2,
                "explanation": "EXPL-SECRET",
                "topic": "loops",
                "qtype": "recall",
                "difficulty": "beginner",
            }
        ],
    }
    now = datetime.now(UTC)
    return ps.Session("sid", "quiz", now + timedelta(hours=1), now, payload)


def test_the_quiz_view_has_questions_and_options_and_no_key():
    view = ps.quiz_view(quiz_session())
    assert view.id == "sid" and view.title == "Loops" and view.started_at.year == 2026 and view.expires_at is not None
    q = view.questions[0]
    assert (q.id, q.prompt, q.topic, q.difficulty) == ("q1", "What?", "loops", "beginner")
    assert [(o.id, o.text) for o in q.options] == [("a", "red"), ("b", "green"), ("c", "blue"), ("d", "pink")]
    dumped = view.model_dump_json()
    for secret in ("EXPL-SECRET", "correct", "qtype"):
        assert secret not in dumped


def test_a_session_never_shows_its_payload_in_a_repr_or_log_line():
    session = quiz_session()
    assert "EXPL-SECRET" not in repr(session) and "correct_index" not in str(session)
