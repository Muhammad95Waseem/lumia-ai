from datetime import timedelta
from typing import Any

import pytest

from app.errors import AppError
from app.steps import maintenance as m
from tests.conftest import NOW, USER_A, USER_B, FakeAI, FakeDB


def ago(**kw: float) -> str:
    return (NOW - timedelta(**kw)).isoformat()


async def test_month_guard_below_the_ceilings_writes_nothing() -> None:
    db = FakeDB()
    db.tables["usage_quotas"] = [
        {"owner": "global", "window_key": "mo:2026-11", "activity": "sandbox_creations", "used": 10}
    ]
    out = await m.month_guard(db, NOW)
    assert out == {"sandbox_creations": 10, "sandbox_cpu_s": 0, "sandbox_gb_s": 0, "tripped": []}
    assert not any(q[1] == "upsert" for q in db.queries)


async def test_month_guard_records_the_flag_and_never_touches_counters() -> None:
    db = FakeDB()
    db.tables["usage_quotas"] = [
        {"owner": "global", "window_key": "mo:2026-11", "activity": "sandbox_cpu_s", "used": 14_400},
        {"owner": "global", "window_key": "mo:2026-10", "activity": "sandbox_creations", "used": 99_999},  # last month
    ]
    out = await m.month_guard(db, NOW)
    assert out["tripped"] == ["sandbox_cpu_s"] and out["sandbox_creations"] == 0
    flag = [r for r in db.tables["usage_quotas"] if r["activity"] == "sandbox_guard"]
    assert len(flag) == 1 and flag[0]["window_key"] == "mo:2026-11" and flag[0]["used"] == 1
    assert next(r for r in db.tables["usage_quotas"] if r["activity"] == "sandbox_cpu_s")["used"] == 14_400
    await m.month_guard(db, NOW)
    assert (
        len([r for r in db.tables["usage_quotas"] if r["activity"] == "sandbox_guard"]) == 1
    )  # upsert, not a second row


async def test_redrive_runs_only_jobs_that_are_due(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDB()
    db.tables["topic_match_jobs"] = [
        {
            "user_id": USER_A,
            "event_id": "e-queued-old",
            "status": "queued",
            "attempts": 0,
            "updated_at": ago(minutes=30),
        },
        {
            "user_id": USER_A,
            "event_id": "e-queued-new",
            "status": "queued",
            "attempts": 0,
            "updated_at": ago(minutes=1),
        },
        {
            "user_id": USER_A,
            "event_id": "e-failed-due",
            "status": "failed",
            "attempts": 2,
            "updated_at": ago(minutes=45),
        },
        {
            "user_id": USER_A,
            "event_id": "e-failed-wait",
            "status": "failed",
            "attempts": 2,
            "updated_at": ago(minutes=20),
        },
        {"user_id": USER_B, "event_id": "e-stuck", "status": "running", "attempts": 1, "updated_at": ago(minutes=30)},
        {"user_id": USER_B, "event_id": "e-running", "status": "running", "attempts": 1, "updated_at": ago(minutes=2)},
        {"user_id": USER_B, "event_id": "e-done", "status": "done", "attempts": 1, "updated_at": ago(days=3)},
    ]
    ran: list[str] = []

    async def fake_run(db_: Any, cfg: Any, ai: Any, name: str, payload: dict[str, Any]) -> dict[str, Any]:
        assert name == "match-topics"
        ran.append(payload["event_id"])
        if payload["event_id"] == "e-stuck":
            raise AppError(503, "ai_busy", "busy")
        return {}

    monkeypatch.setattr(m, "run_step", fake_run)
    out = await m.redrive_topic_matches(db, settings, FakeAI(), NOW)
    assert sorted(ran) == ["e-failed-due", "e-queued-old", "e-stuck"]
    assert out == {"due": 3, "done": 2, "failed": 1}


async def test_redrive_respects_the_batch_size(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDB()
    db.tables["topic_match_jobs"] = [
        {
            "user_id": USER_A,
            "event_id": f"e{i}",
            "status": "queued",
            "attempts": 0,
            "updated_at": ago(hours=2, minutes=i),
        }
        for i in range(5)
    ]

    async def ok(*a: Any, **k: Any) -> dict[str, Any]:
        return {}

    monkeypatch.setattr(m, "run_step", ok)
    assert (await m.redrive_topic_matches(db, settings, FakeAI(), NOW, batch=2))["done"] == 2


async def test_rebuild_visits_each_user_once() -> None:
    db = FakeDB(recompute_user_topic_statuses=4)
    db.tables["subjects"] = [{"user_id": USER_A}, {"user_id": USER_A}, {"user_id": USER_B}]
    assert await m.rebuild_topic_statuses(db) == 8
    assert sorted(p["p_user"] for p in db.called("recompute_user_topic_statuses")) == [USER_A, USER_B]


async def test_candidates_need_events_newer_than_the_last_insight() -> None:
    db = FakeDB()
    db.tables["learning_events"] = [
        {"user_id": USER_A, "occurred_at": ago(hours=2)},  # newer than A's insight: candidate
        {"user_id": USER_A, "occurred_at": ago(days=2)},
        {"user_id": USER_B, "occurred_at": ago(hours=30)},  # older than B's insight: not a candidate
        {"user_id": "c" * 8, "occurred_at": ago(days=20)},  # outside the look-back window
    ]
    db.tables["tutor_insights"] = [
        {"user_id": USER_A, "created_at": ago(hours=20)},
        {"user_id": USER_B, "created_at": ago(hours=24)},
    ]
    db.tables["profiles"] = [
        {"user_id": USER_A, "timezone": "Pacific/Kiritimati"},
        {"user_id": USER_B, "timezone": "UTC"},
    ]
    assert await m.insight_candidates(db, NOW) == [m.InsightCandidate(USER_A, "2026-11-29")]


async def test_candidates_include_users_without_any_insight() -> None:
    db = FakeDB()
    db.tables["learning_events"] = [{"user_id": USER_A, "occurred_at": ago(hours=1)}]
    assert [c.user_id for c in await m.insight_candidates(db, NOW)] == [USER_A]


class InsightHarness:
    def __init__(self, monkeypatch: pytest.MonkeyPatch, results: dict[str, Any]) -> None:
        self.results, self.ran = results, []
        monkeypatch.setattr(m, "has_step", lambda name: True)
        monkeypatch.setattr(m, "run_step", self.run)
        self.db = FakeDB(consume_quotas=None, refund_quota=None)
        self.db.tables["learning_events"] = [{"user_id": u, "occurred_at": ago(hours=1)} for u in results]

    async def run(self, db: Any, cfg: Any, ai: Any, name: str, payload: dict[str, Any]) -> dict[str, Any]:
        self.ran.append((name, payload))
        out = self.results[payload["user_id"]]
        if isinstance(out, Exception):
            raise out
        return out


async def test_daily_insights_charges_runs_and_refunds_correctly(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    h = InsightHarness(
        monkeypatch, {USER_A: {"generated": True, "insight_id": "i"}, USER_B: {"generated": False, "insight_id": None}}
    )
    out = await m.daily_insights(h.db, settings, FakeAI(), NOW, 60)
    assert out["candidates"] == 2 and out["generated"] == 1 and out["no_result"] == 1
    assert all(name == "insights-generate" and set(p) == {"user_id", "local_date"} for name, p in h.ran)
    charged = h.db.called("consume_quotas")
    assert len(charged) == 2 and {i["activity"] for i in charged[0]["p_items"]} == {"insights", "gemini"}  # SD5
    refunded_owners = {p["p_owner"] for p in h.db.called("refund_quota")}
    assert refunded_owners == {USER_B, "global"}  # only the user with no result got a refund


async def test_daily_insights_refunds_when_the_step_fails(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    h = InsightHarness(monkeypatch, {USER_A: AppError(503, "ai_busy", "busy")})
    out = await m.daily_insights(h.db, settings, FakeAI(), NOW, 60)
    assert out["failed"] == 1 and out["generated"] == 0
    assert len(h.db.called("refund_quota")) == 4  # insights daily + weekly, gemini user + global


async def test_daily_insights_skips_a_user_whose_allowance_is_full(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    h = InsightHarness(monkeypatch, {USER_A: {"generated": True}})
    h.db.responses["consume_quotas"] = f"insights:d:{NOW:%Y-%m-%d}"
    out = await m.daily_insights(h.db, settings, FakeAI(), NOW, 60)
    assert out["skipped_limit"] == 1 and h.ran == [] and h.db.called("refund_quota") == []


async def test_daily_insights_stops_at_the_time_budget(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    h = InsightHarness(monkeypatch, {USER_A: {"generated": True}})
    out = await m.daily_insights(h.db, settings, FakeAI(), NOW, -1)
    assert out["not_run"] == 1 and h.ran == []


async def test_daily_insights_without_the_step_does_nothing(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(m, "has_step", lambda name: False)
    db = FakeDB()
    assert (await m.daily_insights(db, settings, FakeAI(), NOW, 60))["candidates"] == 0
    assert db.queries == []


async def test_usage_summary_totals_by_activity() -> None:
    db = FakeDB()
    db.tables["usage_quotas"] = [
        {"owner": USER_A, "window_key": "d:2026-11-28", "activity": "chat", "used": 3},
        {"owner": USER_B, "window_key": "d:2026-11-28", "activity": "chat", "used": 4},
        {"owner": "global", "window_key": "p:2026-11-28", "activity": "gemini", "used": 9},
        {"owner": USER_A, "window_key": "d:2026-11-27", "activity": "chat", "used": 50},
    ]
    assert await m.usage_summary(db, NOW) == {"chat_daily": 7, "gemini_global_pacific": 9}
