from datetime import UTC, datetime
from typing import Any

import pytest

from app import events
from app.errors import AppError
from tests.conftest import USER_A, FakeDB


def new_db(created: bool = True) -> FakeDB:
    db = FakeDB(record_learning_event={"event_id": "e-1", "created": created, "points": 5})
    db.tables["profiles"] = [{"user_id": USER_A, "timezone": "Asia/Karachi"}]
    return db


@pytest.fixture
def started(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    calls: list[tuple[str, dict[str, Any]]] = []

    async def fake(cfg: Any, name: str, payload: dict[str, Any]) -> None:
        calls.append((name, payload))

    monkeypatch.setattr(events, "start_workflow", fake)
    return calls


def test_local_date_uses_the_users_zone() -> None:
    late = datetime(2026, 11, 27, 20, 30, tzinfo=UTC)  # 01:30 next day in Karachi (UTC+5)
    assert events.local_date_of(late, "Asia/Karachi") == "2026-11-28"
    assert events.local_date_of(late, "UTC") == "2026-11-27"
    assert events.local_date_of(late, "Not/AZone") == "2026-11-27"  # unknown zone falls back to UTC


async def test_record_calls_the_function_with_the_local_date(started: list[Any]) -> None:
    db = new_db()
    when = datetime(2026, 11, 27, 20, 30, tzinfo=UTC)
    out = await events.record(
        db,
        USER_A,
        type="quiz_submitted",
        ref_key="quiz:q1",
        idempotency_key="k1",
        payload={"percent": 80},
        occurred_at=when,
    )
    assert out == events.RecordedEvent(event_id="e-1", created=True, points=5)
    params = db.called("record_learning_event")[0]
    assert params["p_user"] == USER_A and params["p_local_date"] == "2026-11-28"
    assert (
        params["p_type"] == "quiz_submitted"
        and params["p_ref_key"] == "quiz:q1"
        and params["p_payload"] == {"percent": 80}
    )
    assert params["p_idempotency_key"] == "k1" and params["p_course"] is None and params["p_activity"] is None


async def test_a_new_event_starts_topic_matching(started: list[Any]) -> None:
    await events.record(new_db(), USER_A, type="reading_completed", ref_key="reading:a", idempotency_key="k")
    assert started == [("topic-matching", {"user_id": USER_A, "event_id": "e-1"})]


async def test_a_repeat_is_idempotent_and_starts_nothing(started: list[Any]) -> None:
    out = await events.record(
        new_db(created=False), USER_A, type="reading_completed", ref_key="reading:a", idempotency_key="k"
    )
    assert out.created is False and started == []


async def test_workflow_failure_never_fails_the_request(monkeypatch: pytest.MonkeyPatch) -> None:
    async def failing(cfg: Any, name: str, payload: dict[str, Any]) -> None:
        raise AppError(502, "internal_error", "no")

    monkeypatch.setattr(events, "start_workflow", failing)
    out = await events.record(new_db(), USER_A, type="reading_completed", ref_key="reading:a", idempotency_key="k")
    assert out.event_id == "e-1"


async def test_missing_profile_defaults_to_utc(started: list[Any]) -> None:
    db = FakeDB(record_learning_event={"event_id": "e", "created": True, "points": 0})
    await events.record(
        db,
        USER_A,
        type="reading_completed",
        ref_key="r",
        idempotency_key="k",
        occurred_at=datetime(2026, 1, 1, 23, 0, tzinfo=UTC),
    )
    assert db.called("record_learning_event")[0]["p_local_date"] == "2026-01-01"
