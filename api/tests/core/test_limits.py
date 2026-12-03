import asyncio
from datetime import UTC, datetime
from typing import Any

import pytest

from app import limits
from app.errors import AppError
from tests.conftest import USER_A, FakeDB

MON = datetime(2026, 11, 9, 12, 0, tzinfo=UTC)


def test_window_keys() -> None:
    w = limits.windows(MON)
    assert w["daily"] == "d:2026-11-09" and w["weekly"] == "w:2026-W46" and w["minute"] == "m:2026-11-09T12:00"
    assert w["pacific"] == "p:2026-11-09"
    assert (
        limits.windows(datetime(2026, 11, 9, 3, 0, tzinfo=UTC))["pacific"] == "p:2026-11-08"
    )  # still Sunday in Pacific


def test_reset_times() -> None:
    assert limits.reset_at("d:x", MON) == datetime(2026, 11, 10, tzinfo=UTC)
    assert limits.reset_at("w:x", MON) == datetime(2026, 11, 16, tzinfo=UTC)
    assert limits.reset_at("m:x", MON) == datetime(2026, 11, 9, 12, 1, tzinfo=UTC)
    assert limits.reset_at("p:x", MON) == datetime(
        2026, 11, 10, 8, 0, tzinfo=UTC
    )  # Pacific midnight, UTC-8 in November


def test_reset_handles_non_utc_input() -> None:
    from datetime import timedelta, timezone

    karachi = MON.astimezone(timezone(timedelta(hours=5)))
    assert limits.reset_at("d:x", karachi) == datetime(2026, 11, 10, tzinfo=UTC)


def test_build_items(settings: Any) -> None:
    items = limits.build_items(settings, USER_A, "run", MON)
    assert [(i["window"], i["limit"]) for i in items] == [
        ("d:2026-11-09", 60),
        ("w:2026-W46", 200),
        ("m:2026-11-09T12:00", 10),
    ]
    assert len(limits.build_items(settings, USER_A, "chat", MON)) == 2  # no per-minute counter
    assert limits.build_items(settings, USER_A, "quiz_gen", MON, n=2)[0]["n"] == 2


def test_gemini_items_use_the_ceiling(settings: Any) -> None:
    user, glob = limits.gemini_items(settings, USER_A, MON)
    assert user["owner"] == USER_A and user["limit"] == 200  # 40% of 500
    assert glob["owner"] == "global" and glob["limit"] == 400 and glob["window"] == "p:2026-11-09"  # 80%


def test_environment_override_and_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LIMIT_CHAT_DAILY", "7")
    assert limits.limit("chat", "daily") == 7
    monkeypatch.setenv("LIMIT_CHAT_DAILY", "many")
    with pytest.raises(ValueError, match="LIMIT_CHAT_DAILY"):
        limits.validate_env()
    monkeypatch.setenv("LIMIT_CHAT_DAILY", "-1")
    with pytest.raises(ValueError, match="negative"):
        limits.validate_env()
    monkeypatch.setenv("LIMIT_CHAT_DAILY", "")
    limits.validate_env()
    assert limits.limit("chat", "daily") == 60


async def test_charge_returns_items(settings: Any) -> None:
    db = FakeDB(consume_quotas=None)
    items = limits.build_items(settings, USER_A, "chat", MON)
    assert await limits.charge(db, settings, items, MON) == items
    assert db.called("consume_quotas") == [{"p_items": items}]


async def test_charge_refused_gives_429_with_reset(settings: Any) -> None:
    db = FakeDB(consume_quotas="chat:d:2026-11-09")
    with pytest.raises(AppError) as err:
        await limits.charge(db, settings, [], MON)
    e = err.value
    assert (e.status, e.code) == (429, "limit_reached")
    assert e.details["activity"] == "chat" and e.details["scope"] == "user"
    assert e.details["resets_at"] == "2026-11-10T00:00:00+00:00"


async def test_global_ceiling_is_reported_as_global(settings: Any) -> None:
    db = FakeDB(consume_quotas="gemini:p:2026-11-09")
    with pytest.raises(AppError) as err:
        await limits.charge(db, settings, [], MON)
    assert err.value.details["scope"] == "global" and "capacity" in err.value.message


async def test_refund_sends_every_item(settings: Any) -> None:
    db = FakeDB(refund_quota=None)
    await limits.refund(db, limits.build_items(settings, USER_A, "quiz_gen", MON, n=2))
    calls = db.called("refund_quota")
    assert len(calls) == 2 and calls[0] == {
        "p_owner": USER_A,
        "p_window": "d:2026-11-09",
        "p_activity": "quiz_gen",
        "p_n": 2,
    }


class AtomicQuotas:
    """Python model of public.consume_quotas: all counters move or none do. A lock stands in for the row locks."""

    def __init__(self) -> None:
        self.used: dict[tuple[str, str, str], int] = {}
        self.lock = asyncio.Lock()

    async def __call__(self, params: dict[str, Any]) -> Any:
        async with self.lock:
            items = params["p_items"]
            for it in items:
                if self.used.get((it["owner"], it["window"], it["activity"]), 0) + it["n"] > it["limit"]:
                    return f"{it['activity']}:{it['window']}"
            for it in items:
                k = (it["owner"], it["window"], it["activity"])
                self.used[k] = self.used.get(k, 0) + it["n"]
            return None


async def test_two_concurrent_charges_one_wins_and_nothing_is_half_counted(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LIMIT_QUIZ_GEN_DAILY", "1")
    quotas = AtomicQuotas()

    class Db:
        def rpc(self, name: str, params: dict[str, Any]) -> Any:
            class Call:
                async def execute(self_inner) -> Any:  # noqa: N805
                    await asyncio.sleep(0)
                    return type("R", (), {"data": await quotas(params)})()

            return Call()

    items = limits.build_items(settings, USER_A, "quiz_gen", MON) + limits.gemini_items(settings, USER_A, MON)
    results = await asyncio.gather(
        limits.charge(Db(), settings, items, MON),
        limits.charge(Db(), settings, items, MON),
        return_exceptions=True,
    )
    assert sum(isinstance(r, AppError) for r in results) == 1 and sum(isinstance(r, list) for r in results) == 1
    assert quotas.used[(USER_A, "d:2026-11-09", "quiz_gen")] == 1
    assert quotas.used[(USER_A, "d:2026-11-09", "gemini")] == 1  # the refused request did not count its other items


async def test_usage_reports_every_activity() -> None:
    db = FakeDB()
    db.tables["usage_quotas"] = [
        {"owner": USER_A, "window_key": "d:2026-11-09", "activity": "chat", "used": 61},  # above the cap: clamped
        {"owner": USER_A, "window_key": "w:2026-W46", "activity": "chat", "used": 10},
        {"owner": USER_A, "window_key": "d:2026-11-08", "activity": "run", "used": 5},  # yesterday: ignored
        {"owner": "someone-else", "window_key": "d:2026-11-09", "activity": "run", "used": 9},  # not the caller
    ]
    res = await limits.usage(db, USER_A, MON)
    assert set(res.activities) == {
        "chat",
        "quiz_gen",
        "quiz_attempt",
        "task_gen",
        "run",
        "submit",
        "course_gen",
        "insights",
    }
    chat = res.activities["chat"]
    assert chat.daily and (chat.daily.limit, chat.daily.used, chat.daily.remaining) == (60, 60, 0)
    assert chat.weekly and (chat.weekly.used, chat.weekly.remaining) == (10, 290)
    assert chat.daily.resets_at == datetime(2026, 11, 10, tzinfo=UTC)
    run = res.activities["run"].daily
    assert run and run.used == 0 and run.remaining == 60
