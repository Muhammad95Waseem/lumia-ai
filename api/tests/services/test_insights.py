"""Tutor Insights (PRD ANL-T1..T5): evidence rules, idempotency, failure keeps the previous insight,
no raw chat text and no ids in the prompt, charging order and refunds."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from app.ai_schemas.insights import InsightOut
from app.errors import AppError
from app.services import insights
from app.steps.insights import insights_generate
from tests.services.fakes import FakeAi, FakeDB, FakeLimits, no_slot

NOW = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
TODAY = date(2026, 11, 28)
UID = "11111111-1111-1111-1111-111111111111"
COURSE_ID = "22222222-2222-2222-2222-222222222222"


def qev(days_ago: float, percent: int, per_topic: dict[str, list[int]]) -> dict[str, Any]:
    return {
        "occurred_at": (NOW - timedelta(days=days_ago)).isoformat(),
        "payload": {
            "percent": percent,
            "correct": 1,
            "total": 4,
            "difficulty": "beginner",
            "source": "standalone",
            "per_topic": per_topic,
        },
    }


def raw(**over: Any) -> dict[str, Any]:
    scores = {"theory": None, "logic": None, "languages": None, "accuracy": 62.0, "speed": None}
    base: dict[str, Any] = {
        "last_insight": None,
        "today_exists": False,
        "total_events": 6,
        "events_since_last": 6,
        "radar_latest": {
            "taken_at": NOW.isoformat(),
            "scores": scores,
            "evidence_counts": {"theory": {"have": 4, "need": 10, "unit": "conceptual questions"}},
        },
        "radar_at_last_insight": None,
        "radar_30d_ago": None,
        "recent_quizzes": [
            qev(1, 25, {"loops": [1, 4]}),
            qev(2, 25, {"loops": [1, 4]}),
            qev(3, 100, {"lists": [4, 4]}),
        ],
        "recent_codings": [],
        "courses": [],
    }
    base.update(over)
    return base


def last_insight(hours_ago: float, text: str = "Earlier note.") -> dict[str, Any]:
    return {
        "id": "ins-1",
        "local_date": (NOW - timedelta(hours=hours_ago)).date().isoformat(),
        "text": text,
        "action": None,
        "created_at": (NOW - timedelta(hours=hours_ago)).isoformat(),
    }


def out(**kw: Any) -> InsightOut:
    base: dict[str, Any] = {
        "observations": ["Your loops results are improving."],
        "action": "none",
        "topic": "",
        "course_ref": 0,
        "dimension": "none",
    }
    base.update(kw)
    return InsightOut(**base)


def metrics(**over: Any) -> insights.Metrics:
    return insights.parse_metrics(raw(**over))


# ---- the evidence decision ---------------------------------------------------------------------------
def test_too_little_evidence_is_insufficient() -> None:
    assert insights.decide(metrics(total_events=2), NOW) == "insufficient_evidence"
    assert insights.decide(metrics(recent_quizzes=[], recent_codings=[]), NOW) == "insufficient_evidence"


def test_the_first_insight_is_generated() -> None:
    assert insights.decide(metrics(), NOW) == "generate"


def test_a_stored_insight_is_reused_for_six_hours() -> None:
    m = metrics(last_insight=last_insight(2), events_since_last=20)
    assert insights.decide(m, NOW) == "no_new_evidence"


def test_new_evidence_means_three_new_events() -> None:
    assert insights.decide(metrics(last_insight=last_insight(8), events_since_last=2), NOW) == "no_new_evidence"
    assert insights.decide(metrics(last_insight=last_insight(8), events_since_last=3), NOW) == "generate"


def test_a_big_radar_move_is_new_evidence() -> None:
    before = {"scores": {"theory": None, "logic": None, "languages": None, "accuracy": 40.0, "speed": None}}
    m = metrics(last_insight=last_insight(8), events_since_last=0, radar_at_last_insight=before)
    assert insights.decide(m, NOW) == "generate"  # accuracy 40 -> 62


# ---- the prompt is built from aggregates only --------------------------------------------------------
def test_prompt_has_topics_and_no_ids_or_markup() -> None:
    course = {"course_id": COURSE_ID, "title": "Python <metrics> basics", "percent": 40, "current_title": "Loops"}
    m = metrics(courses=[course])
    prompt_in, allowed = insights.build_prompt_input(m, NOW)
    from app.prompts.insights import build_insight_prompt

    prompt = build_insight_prompt(prompt_in)
    assert COURSE_ID not in prompt and UID not in prompt
    assert prompt.count("<metrics>") == 1 and prompt.count("</metrics>") == 1  # a title cannot close the block
    assert "loops" in prompt and allowed.courses[0].course_id == COURSE_ID


def test_weak_and_strong_topics_need_enough_results() -> None:
    m = metrics(
        recent_quizzes=[
            qev(1, 25, {"loops": [1, 4]}),
            qev(2, 25, {"loops": [1, 4]}),
            qev(3, 100, {"lists": [4, 4]}),
            qev(4, 0, {"rare": [0, 2]}),
        ]
    )
    prompt_in, _ = insights.build_prompt_input(m, NOW)
    assert [t.topic for t in prompt_in.needs_practice] == ["loops"]
    assert [t.topic for t in prompt_in.going_well] == ["lists"]  # "rare" has only 2 results: not rated


# ---- generating ------------------------------------------------------------------------------------
async def test_generate_stores_a_validated_insight(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    db = FakeDB(insight_metrics=raw(), save_tutor_insight={"id": "i1", "created": True})
    ai = FakeAi(
        [
            out(
                observations=["Loops need more practice.", "Lists look steady."],
                action="practice_topic",
                topic="Loops",
                dimension="accuracy",
            )
        ]
    )
    result = await insights.generate_for_user(db, ai, UID, TODAY, NOW)  # type: ignore[arg-type]
    assert result == {"generated": True, "insight_id": "i1"}
    saved = db.called("save_tutor_insight")[0]
    assert saved["p_text"] == "Loops need more practice.\n\nLists look steady."
    assert saved["p_action"] == "practice_topic" and saved["p_replace"] is False
    assert saved["p_evidence_ref"] == {
        "topic": "loops",
        "course_id": None,
        "activity_id": None,
        "dimension": "accuracy",
        "events": 6,
        "since": "2026-11-28",
    }


async def test_the_prompt_never_reads_chats_or_carries_the_user_id(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    db = FakeDB(insight_metrics=raw(), save_tutor_insight={"id": "i1"})
    ai = FakeAi([out()])
    await insights.generate_for_user(db, ai, UID, TODAY, NOW)  # type: ignore[arg-type]
    assert not db.tables_read() & {"chat_messages", "chat_sessions", "chat_generations"}
    sent = ai.json_calls[0]
    assert UID not in sent["prompt"] and "@" not in sent["prompt"]
    assert sent["max"] <= 800 and "<metrics>" in sent["prompt"]


async def test_an_action_on_an_unknown_topic_is_dropped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    db = FakeDB(insight_metrics=raw(), save_tutor_insight={"id": "i1"})
    await insights.generate_for_user(db, FakeAi([out(action="take_quiz", topic="quantum physics")]), UID, TODAY, NOW)  # type: ignore[arg-type]
    saved = db.called("save_tutor_insight")[0]
    assert saved["p_action"] is None and saved["p_evidence_ref"]["topic"] is None


async def test_continue_course_maps_the_reference_to_the_real_course(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    course = {"course_id": COURSE_ID, "title": "Python basics", "percent": 40, "current_title": "Loops"}
    db = FakeDB(insight_metrics=raw(courses=[course]), save_tutor_insight={"id": "i1"})
    await insights.generate_for_user(db, FakeAi([out(action="continue_course", course_ref=1)]), UID, TODAY, NOW)  # type: ignore[arg-type]
    saved = db.called("save_tutor_insight")[0]
    assert saved["p_action"] == "continue_course" and saved["p_evidence_ref"]["course_id"] == COURSE_ID
    db2 = FakeDB(insight_metrics=raw(courses=[course]), save_tutor_insight={"id": "i2"})
    await insights.generate_for_user(db2, FakeAi([out(action="continue_course", course_ref=2)]), UID, TODAY, NOW)  # type: ignore[arg-type]
    assert db2.called("save_tutor_insight")[0]["p_action"] is None


async def test_same_day_regeneration_replaces_that_days_row(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    db = FakeDB(
        insight_metrics=raw(last_insight=last_insight(8), today_exists=True, events_since_last=4),
        save_tutor_insight={"id": "ins-1"},
    )
    await insights.generate_for_user(db, FakeAi([out()]), UID, TODAY, NOW)  # type: ignore[arg-type]
    assert db.called("save_tutor_insight")[0]["p_replace"] is True


# ---- failure keeps the previous insight; no claim without evidence -----------------------------------------
@pytest.mark.parametrize(
    "text",
    [
        "You have mastered loops.",
        "You failed the last quiz.",
        "Mastery of lists is clear.",
        "See https://example.com",
        "Use <b>this</b>",
    ],
)
async def test_unsupported_claims_are_refused_and_nothing_is_written(
    monkeypatch: pytest.MonkeyPatch, text: str
) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    db = FakeDB(insight_metrics=raw(), save_tutor_insight={"id": "i1"})
    with pytest.raises(AppError) as e:
        await insights.generate_for_user(db, FakeAi([out(observations=[text])]), UID, TODAY, NOW)  # type: ignore[arg-type]
    assert e.value.code == "ai_invalid_output"
    assert db.called("save_tutor_insight") == []


async def test_a_gemini_failure_writes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(insights, "gemini_slot", no_slot)
    db = FakeDB(insight_metrics=raw(last_insight=last_insight(30)), save_tutor_insight={"id": "i1"})
    with pytest.raises(AppError) as e:
        await insights.generate_for_user(db, FakeAi([AppError(503, "ai_unavailable", "down")]), UID, TODAY, NOW)  # type: ignore[arg-type]
    assert e.value.code == "ai_unavailable" and db.called("save_tutor_insight") == []


async def test_without_evidence_the_model_is_not_called() -> None:
    ai = FakeAi([])
    for r in (raw(total_events=1), raw(last_insight=last_insight(0.1))):
        result = await insights.generate_for_user(FakeDB(insight_metrics=r), ai, UID, TODAY, NOW)  # type: ignore[arg-type]
        assert result["generated"] is False
    assert ai.json_calls == []
    assert (
        await insights.generate_for_user(
            FakeDB(insight_metrics=raw(last_insight=last_insight(0.1))), ai, UID, TODAY, NOW
        )
    )["insight_id"] == "ins-1"  # type: ignore[arg-type]


# ---- the step ----------------------------------------------------------------------------------------
async def test_the_step_validates_its_payload_and_delegates(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    async def fake(db: Any, ai: Any, user_id: str, local_date: date) -> dict[str, Any]:
        seen.update(user_id=user_id, local_date=local_date)
        return {"generated": False, "insight_id": None}

    monkeypatch.setattr(insights, "generate_for_user", fake)
    out_ = await insights_generate(FakeDB(), None, None, {"user_id": UID, "local_date": "2026-11-28"})  # type: ignore[arg-type]
    assert out_ == {"generated": False, "insight_id": None}
    assert seen == {"user_id": UID, "local_date": TODAY}
    for bad in (
        {"local_date": "2026-11-28"},
        {"user_id": "nope", "local_date": "2026-11-28"},
        {"user_id": UID, "local_date": "x"},
    ):
        with pytest.raises(AppError) as e:
            await insights_generate(FakeDB(), None, None, bad)  # type: ignore[arg-type]
        assert e.value.status == 422


# ---- the refresh route ---------------------------------------------------------------------------
def stored_insight(insight_id: str = "i1") -> dict[str, Any]:
    return {
        "user_id": UID,
        "id": insight_id,
        "local_date": "2026-11-28",
        "text": "Note.",
        "action": None,
        "evidence_ref": None,
        "feedback": None,
        "created_at": NOW.isoformat(),
    }


async def test_refresh_without_evidence_costs_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    lim = FakeLimits()
    monkeypatch.setattr(insights, "limits", lim)

    async def boom(*_a: Any, **_k: Any) -> dict[str, Any]:
        raise AssertionError("the step must not run")

    monkeypatch.setattr(insights, "run_step", boom)
    db = FakeDB({"profiles": [{"user_id": UID, "timezone": "Asia/Karachi"}]}, insight_metrics=raw(total_events=1))
    res = await insights.refresh(db, None, FakeAi(), UID)  # type: ignore[arg-type]
    assert res.reason == "insufficient_evidence" and res.insight is None and lim.charged == []


async def test_refresh_charges_before_the_step_and_returns_the_new_insight(monkeypatch: pytest.MonkeyPatch) -> None:
    order: list[str] = []
    lim = FakeLimits()
    real_charge = lim.charge

    async def charge(*a: Any, **k: Any) -> Any:
        order.append("charge")
        return await real_charge(*a, **k)

    lim.charge = charge  # type: ignore[method-assign]

    async def run_step(db: Any, cfg: Any, ai: Any, name: str, payload: dict[str, Any]) -> dict[str, Any]:
        order.append(name)
        assert payload["user_id"] == UID and payload["local_date"]
        return {"generated": True, "insight_id": "i1"}

    monkeypatch.setattr(insights, "limits", lim)
    monkeypatch.setattr(insights, "run_step", run_step)
    db = FakeDB(
        {"profiles": [{"user_id": UID, "timezone": "UTC"}], "tutor_insights": [stored_insight()]}, insight_metrics=raw()
    )
    res = await insights.refresh(db, None, FakeAi(), UID)  # type: ignore[arg-type]
    assert order == ["charge", "insights-generate"]
    assert res.reason == "generated" and res.insight is not None and res.insight.id == "i1"
    assert [i["activity"] for i in lim.charged[0]] == ["insights", "gemini"] and lim.refunded == []


async def test_a_failed_step_is_refunded_and_the_error_surfaces(monkeypatch: pytest.MonkeyPatch) -> None:
    lim = FakeLimits()

    async def run_step(*_a: Any, **_k: Any) -> dict[str, Any]:
        raise AppError(502, "ai_invalid_output", "bad")

    monkeypatch.setattr(insights, "limits", lim)
    monkeypatch.setattr(insights, "run_step", run_step)
    db = FakeDB({"profiles": [{"user_id": UID, "timezone": "UTC"}]}, insight_metrics=raw())
    with pytest.raises(AppError) as e:
        await insights.refresh(db, None, FakeAi(), UID)  # type: ignore[arg-type]
    assert e.value.code == "ai_invalid_output" and lim.refunded == lim.charged and len(lim.refunded) == 1


async def test_a_step_that_generated_nothing_is_refunded(monkeypatch: pytest.MonkeyPatch) -> None:
    lim = FakeLimits()

    async def run_step(*_a: Any, **_k: Any) -> dict[str, Any]:
        return {"generated": False, "insight_id": "i1"}  # another request got there first

    monkeypatch.setattr(insights, "limits", lim)
    monkeypatch.setattr(insights, "run_step", run_step)
    db = FakeDB(
        {"profiles": [{"user_id": UID, "timezone": "UTC"}], "tutor_insights": [stored_insight()]}, insight_metrics=raw()
    )
    res = await insights.refresh(db, None, FakeAi(), UID)  # type: ignore[arg-type]
    assert res.reason == "no_new_evidence" and res.insight is not None and len(lim.refunded) == 1


async def test_a_full_allowance_stops_the_refresh_before_the_step(monkeypatch: pytest.MonkeyPatch) -> None:
    lim = FakeLimits(fail=AppError(429, "limit_reached", "full", activity="insights", scope="user", resets_at="x"))

    async def run_step(*_a: Any, **_k: Any) -> dict[str, Any]:
        raise AssertionError("the step must not run")

    monkeypatch.setattr(insights, "limits", lim)
    monkeypatch.setattr(insights, "run_step", run_step)
    db = FakeDB({"profiles": [{"user_id": UID, "timezone": "UTC"}]}, insight_metrics=raw())
    with pytest.raises(AppError) as e:
        await insights.refresh(db, None, FakeAi(), UID)  # type: ignore[arg-type]
    assert e.value.status == 429 and lim.refunded == []


async def test_the_local_date_follows_the_profile_time_zone() -> None:
    late = datetime(2026, 11, 28, 22, 0, tzinfo=UTC)
    karachi = FakeDB({"profiles": [{"user_id": UID, "timezone": "Asia/Karachi"}]})
    assert await insights._local_date(karachi, UID, late) == date(2026, 11, 29)  # type: ignore[arg-type]
    broken = FakeDB({"profiles": [{"user_id": UID, "timezone": "Not/AZone"}]})
    assert await insights._local_date(broken, UID, late) == date(2026, 11, 28)  # type: ignore[arg-type]


# ---- feedback ------------------------------------------------------------------------------------
async def test_feedback_updates_only_the_callers_insight() -> None:
    db = FakeDB({"tutor_insights": [stored_insight("i1")]})
    await insights.set_feedback(db, UID, "i1", "helpful")  # type: ignore[arg-type]
    assert db.tables["tutor_insights"][0]["feedback"] == "helpful"
    with pytest.raises(AppError) as e:
        await insights.set_feedback(db, "someone-else", "i1", "not_helpful")  # type: ignore[arg-type]
    assert e.value.status == 404 and db.tables["tutor_insights"][0]["feedback"] == "helpful"
