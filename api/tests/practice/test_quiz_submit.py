"""Standalone quiz submission: scoring, key release, idempotency, allowance, event payload (PRD QZ-4..16, EPH-6)."""

import json

import pytest

from app.errors import AppError
from app.schemas.quiz import SubmitQuizRequest
from app.services import practice_submit as ps
from tests.practice.fakes import CFG, KEY, KEY2, OTHER, QUIZ, SECRETS, USER, FakeEvents, new_db, quiz_row

QUIZ_KEYS = {"percent", "correct", "total", "difficulty", "source", "active_seconds", "topic", "per_topic", "items"}
ALL_RIGHT = {"q1": "b", "q2": "c", "q3": "d", "q4": "a"}
MIXED = {"q1": "b", "q2": "a", "q3": None, "q4": "a"}  # right, wrong, unanswered, right


def setup(monkeypatch, rows=None, points=None, **db_kw):
    ev = FakeEvents(points)
    monkeypatch.setattr(ps.events, "record", ev.record)
    return new_db({"ephemeral_sessions": rows if rows is not None else [quiz_row()]}, **db_kw), ev


def body(answers=None) -> SubmitQuizRequest:
    return SubmitQuizRequest(answers=MIXED if answers is None else answers)


async def test_the_result_scores_and_releases_keys_and_explanations_per_question(monkeypatch):
    db, _ = setup(monkeypatch)
    result = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert (result.total, result.correct, result.incorrect, result.unanswered, result.percent) == (4, 2, 1, 1, 50.0)
    assert [(i.question_id, i.selected, i.correct, i.correct_option_id) for i in result.items] == [
        ("q1", "b", True, "b"),
        ("q2", "a", False, "c"),
        ("q3", None, False, "d"),
        ("q4", "a", True, "a"),
    ]
    assert [i.explanation for i in result.items] == [f"SECRET-EXPLANATION-{n}" for n in (1, 2, 3, 4)]
    assert result.attempt_id and result.points_awarded == 0


async def test_unanswered_counts_as_wrong_and_a_perfect_quiz_is_100(monkeypatch):
    db, _ = setup(monkeypatch)
    assert (await ps.submit_quiz(db, CFG, USER, QUIZ, body({k: None for k in ALL_RIGHT}), KEY)).percent == 0.0
    db, _ = setup(monkeypatch)
    assert (await ps.submit_quiz(db, CFG, USER, QUIZ, body(ALL_RIGHT), KEY)).percent == 100.0


async def test_the_event_payload_has_the_agreed_keys(monkeypatch):
    db, ev = setup(monkeypatch, points={"quiz_submitted": 3})
    result = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    (call,) = ev.of("quiz_submitted")
    assert (call["ref_key"], call["idempotency_key"]) == (f"quiz:{QUIZ}", KEY) and "course_id" not in call
    p = call["payload"]
    assert set(p) == QUIZ_KEYS
    assert (p["percent"], p["correct"], p["total"], p["source"], p["topic"]) == (50, 2, 4, "standalone", "loops")
    assert isinstance(p["percent"], int) and p["difficulty"] == "advanced"  # a tie between two levels picks the harder
    assert p["per_topic"] == {"loops": [1, 2], "recursion": [1, 2]}
    assert p["items"] == [
        {"topic": "loops", "type": "recall", "difficulty": "beginner", "correct": True},
        {"topic": "loops", "type": "application", "difficulty": "beginner", "correct": False},
        {"topic": "recursion", "type": "recall", "difficulty": "advanced", "correct": False},
        {"topic": "recursion", "type": "application", "difficulty": "advanced", "correct": True},
    ]
    assert 290 <= p["active_seconds"] <= 310 and result.points_awarded == 3
    assert not any(secret in json.dumps(p) for secret in SECRETS)  # no explanation, no key in the event


async def test_a_requested_difficulty_is_used_for_the_event(monkeypatch):
    row = quiz_row()
    row["payload"]["difficulty"] = "intermediate"
    db, ev = setup(monkeypatch, rows=[row])
    await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert ev.of("quiz_submitted")[0]["payload"]["difficulty"] == "intermediate"


async def test_active_time_is_capped_at_two_minutes_per_question(monkeypatch):
    row = quiz_row()
    row["payload"]["started_at"] = "2026-01-01T00:00:00+00:00"
    db, ev = setup(monkeypatch, rows=[row])
    await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert ev.of("quiz_submitted")[0]["payload"]["active_seconds"] == 480


async def test_the_attempt_and_the_stored_result_are_written_in_one_call(monkeypatch):
    db, _ = setup(monkeypatch)
    result = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    (p,) = db.called("record_standalone_attempt")
    assert (p["p_user"], p["p_session"], p["p_attempt"], p["p_idempotency_key"]) == (USER, QUIZ, result.attempt_id, KEY)
    assert (p["p_total"], p["p_correct"], p["p_score"]) == (4, 2, 50.0)
    assert p["p_per_topic"] == {"loops": [1, 2], "recursion": [1, 2]} and p["p_per_type"] == {
        "recall": [1, 2],
        "application": [1, 2],
    }
    assert p["p_submitted"]["answers"] == MIXED and p["p_submitted"]["result"]["attempt_id"] == result.attempt_id
    assert p["p_submitted"]["idempotency_key"] == KEY and len(p["p_submitted"]["body_hash"]) == 64


async def test_the_quiz_allowance_is_charged_once(monkeypatch):
    db, _ = setup(monkeypatch)
    await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    items = [i for c in db.called("consume_quotas") for i in c["p_items"]]
    assert [(i["activity"], i["limit"], i["n"]) for i in items] == [("quiz_attempt", 30, 1), ("quiz_attempt", 150, 1)]


async def test_unknown_ids_and_empty_submissions_are_refused_before_charging(monkeypatch):
    db, ev = setup(monkeypatch)
    for answers in ({}, {"q9": "a"}, {"q1": "e"}, {"q1": "b", "zzz": None}):
        with pytest.raises(AppError) as e:
            await ps.submit_quiz(db, CFG, USER, QUIZ, body(answers), KEY)
        assert (e.value.status, e.value.code) == (422, "validation_error")
    assert db.called("consume_quotas") == [] and ev.calls == [] and db.called("record_standalone_attempt") == []


async def test_a_replay_with_the_same_key_costs_nothing(monkeypatch):
    db, ev = setup(monkeypatch)
    first = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    charges, events_before = len(db.called("consume_quotas")), len(ev.calls)
    again = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert again == first and len(db.called("consume_quotas")) == charges and len(ev.calls) == events_before
    assert len(db.called("record_standalone_attempt")) == 1


async def test_the_same_key_with_other_answers_is_a_conflict(monkeypatch):
    db, _ = setup(monkeypatch)
    await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    with pytest.raises(AppError) as e:
        await ps.submit_quiz(db, CFG, USER, QUIZ, body(ALL_RIGHT), KEY)
    assert (e.value.status, e.value.code) == (409, "idempotency_conflict")


async def test_a_quiz_is_final_a_second_tab_with_a_new_key_gets_the_first_result(monkeypatch):
    db, ev = setup(monkeypatch)
    first = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    other = await ps.submit_quiz(db, CFG, USER, QUIZ, body(ALL_RIGHT), KEY2)
    assert other == first and other.percent == 50.0 and len(ev.calls) == 1


async def test_a_concurrent_duplicate_is_refunded(monkeypatch):
    db, _ = setup(monkeypatch, race=True)
    result = await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert result.total == 4 and len(db.called("refund_quota")) == 2


async def test_a_failed_submission_refunds_the_allowance(monkeypatch):
    db, _ = setup(monkeypatch)
    db.rpcs["record_standalone_attempt"] = lambda p: (_ for _ in ()).throw(RuntimeError("session_not_active"))
    with pytest.raises(AppError) as e:
        await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert e.value.status == 404 and len(db.called("refund_quota")) == 2


async def test_a_full_counter_stops_the_submission(monkeypatch):
    db, ev = setup(monkeypatch, quota_full="quiz_attempt:d:2026-11-28")
    with pytest.raises(AppError) as e:
        await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
    assert (e.value.status, e.value.code) == (429, "limit_reached") and ev.calls == []


async def test_a_foreign_or_replaced_or_unknown_quiz_is_a_404(monkeypatch):
    for rows, reason in (([quiz_row(user=OTHER)], None), ([quiz_row(status="replaced")], "replaced"), ([], None)):
        db, ev = setup(monkeypatch, rows=rows)
        with pytest.raises(AppError) as e:
            await ps.submit_quiz(db, CFG, USER, QUIZ, body(), KEY)
        assert e.value.status == 404 and e.value.details == ({"reason": reason} if reason else {})
        assert db.called("consume_quotas") == [] and ev.calls == []
    with pytest.raises(AppError) as e2:
        await ps.submit_quiz(db, CFG, USER, "not-a-uuid", body(), KEY)
    assert e2.value.status == 404


async def test_the_key_must_be_a_uuid(monkeypatch):
    db, _ = setup(monkeypatch)
    with pytest.raises(AppError) as e:
        await ps.submit_quiz(db, CFG, USER, QUIZ, body(), "nope")
    assert e.value.status == 422 and db.calls == []


def test_quiz_keys_come_from_the_session_payload_only():
    keys = ps.quiz_keys(quiz_row()["payload"])
    assert [(k.question_id, k.correct_option_id, k.topic, k.qtype) for k in keys] == [
        ("q1", "b", "loops", "recall"),
        ("q2", "c", "loops", "application"),
        ("q3", "d", "recursion", "recall"),
        ("q4", "a", "recursion", "application"),
    ]
    assert all(k.option_ids == ["a", "b", "c", "d"] for k in keys)
