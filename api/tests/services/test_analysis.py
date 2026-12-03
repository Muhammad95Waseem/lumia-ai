"""Radar formulas (PRD ANL-R3, ANL-R4, ANL-R5): fixtures with hand-computed expectations, minimum evidence,
skipped items, concept states, and no Gemini."""

from __future__ import annotations

import inspect
from datetime import UTC, datetime, timedelta
from typing import Any

from app.services import analysis
from app.services.analysis import METHODOLOGY_VERSION, compute_radar, significant_change
from tests.services.fakes import FakeDB

NOW = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
_n = 0


def _when(days_ago: float) -> tuple[str, str]:
    t = NOW - timedelta(days=days_ago)
    return t.isoformat(), t.date().isoformat()


def quiz(
    days_ago: float = 0,
    percent: int = 80,
    total: int = 10,
    items: list[dict[str, Any]] | None = None,
    difficulty: str = "beginner",
    active: int | None = None,
) -> dict[str, Any]:
    global _n
    _n += 1
    at, day = _when(days_ago)
    payload: dict[str, Any] = {
        "percent": percent,
        "correct": percent * total // 100,
        "total": total,
        "difficulty": difficulty,
        "source": "standalone",
    }
    if items is not None:
        payload["items"] = items
    if active is not None:
        payload["active_seconds"] = active
    return {"event_id": f"q{_n}", "occurred_at": at, "local_date": day, "ref_key": f"quiz:{_n}", "payload": payload}


def item(topic: str, correct: bool = True, type_: str = "conceptual", difficulty: str = "beginner") -> dict[str, Any]:
    return {"topic": topic, "type": type_, "difficulty": difficulty, "correct": correct}


def coding(
    ref: str,
    passed: int,
    total: int = 4,
    days_ago: float = 0,
    attempt: int = 1,
    visible: tuple[int, int] = (3, 3),
    hidden: tuple[int | None, int | None] = (2, 2),
    language: str = "python",
    topic: str | None = "loops",
    difficulty: str | None = "beginner",
    active: int | None = None,
    shortcut: bool = False,
) -> dict[str, Any]:
    at, day = _when(days_ago)
    payload = {
        "passed": passed == total,
        "passed_tests": passed,
        "total_tests": total,
        "visible_passed": visible[0],
        "visible_total": visible[1],
        "hidden_passed": hidden[0],
        "hidden_total": hidden[1],
        "language": language,
        "difficulty": difficulty,
        "topic": topic,
        "attempt_number": attempt,
        "active_seconds": active,
        "hint_level": 0,
        "solution_viewed": False,
        "shortcut": shortcut,
        "source": "standalone",
    }
    return {"event_id": f"c-{ref}-{attempt}", "occurred_at": at, "local_date": day, "ref_key": ref, "payload": payload}


def radar(
    quizzes: list[dict[str, Any]] | None = None, codings: list[dict[str, Any]] | None = None
) -> analysis.RadarResult:
    return compute_radar({"quizzes": quizzes or [], "codings": codings or []}, NOW)


# ---- recency ---------------------------------------------------------------------------------------
def test_recency_half_life_is_thirty_days() -> None:
    assert abs(analysis.recency_weight(NOW - timedelta(days=30), NOW) - 0.5) < 1e-9
    assert abs(analysis.recency_weight(NOW - timedelta(days=60), NOW) - 0.25) < 1e-9
    assert analysis.recency_weight(NOW, NOW) == 1.0
    assert analysis.recency_weight(NOW + timedelta(days=3), NOW) == 1.0  # a clock skew never inflates a weight


def test_recent_results_count_more_than_old_ones() -> None:
    old_bad_new_good = radar([quiz(60, 0), quiz(0, 100), quiz(0, 100), quiz(0, 100), quiz(0, 100)])
    all_equal = radar([quiz(0, 0), quiz(0, 100), quiz(0, 100), quiz(0, 100), quiz(0, 100)])
    assert old_bad_new_good.scores["accuracy"] is not None and all_equal.scores["accuracy"] is not None
    assert old_bad_new_good.scores["accuracy"] > all_equal.scores["accuracy"]


# ---- accuracy --------------------------------------------------------------------------------------
def test_accuracy_needs_five_scored_items() -> None:
    four = radar([quiz(0, 80) for _ in range(4)])
    assert four.scores["accuracy"] is None
    assert four.evidence_counts["accuracy"] == {"have": 4, "need": 5, "unit": "scored items"}
    assert radar([quiz(0, 80) for _ in range(5)]).scores["accuracy"] == 80.0


def test_accuracy_averages_quizzes_and_coding_tasks() -> None:
    quizzes = [quiz(0, 100) for _ in range(3)]
    codings = [coding(f"task:{k}", 0, attempt=1) for k in "ab"] + [coding(f"task:{k}", 4, attempt=2) for k in "ab"]
    r = radar(quizzes, codings)
    assert r.scores["accuracy"] == 75.0  # quizzes 100, tasks 100*(0.5*0 + 0.5*1) = 50
    assert r.evidence_counts["accuracy"]["have"] == 5


# ---- logic -----------------------------------------------------------------------------------------
def test_logic_full_marks_and_minimum_evidence() -> None:
    two = radar(codings=[coding(f"task:{i}", 4) for i in range(2)])
    assert two.scores["logic"] is None and two.evidence_counts["logic"]["have"] == 2
    assert radar(codings=[coding(f"task:{i}", 4) for i in range(3)]).scores["logic"] == 100.0


def test_logic_efficiency_penalises_extra_attempts() -> None:
    events = []
    for i in range(3):
        events += [
            coding(f"task:{i}", 0, attempt=1, hidden=(0, 2)),
            coding(f"task:{i}", 2, attempt=2, hidden=(1, 2)),
            coding(f"task:{i}", 4, attempt=3),
        ]
    # final 1.0, edge 1.0, efficiency 1 / (1 + 0.25 * 2) = 2/3  ->  100 * (0.6 + 0.2 + 0.2 * 2/3) = 93.33
    assert radar(codings=events).scores["logic"] == 93.3


def test_logic_caps_a_shortcut_at_forty() -> None:
    one_capped = radar(codings=[coding(f"task:{i}", 4, shortcut=(i == 0)) for i in range(3)])
    assert one_capped.scores["logic"] == 80.0  # (40 + 100 + 100) / 3
    all_capped = radar(codings=[coding(f"task:{i}", 4, shortcut=True) for i in range(3)])
    assert all_capped.scores["logic"] == 40.0


def test_logic_caps_a_hardcoding_pattern() -> None:
    # every visible test passes, no hidden test passes: 3/5 overall, 100 * (0.6*0.6 + 0 + 0.2) = 56 -> capped at 40
    events = [coding(f"task:{i}", 3, total=5, visible=(3, 3), hidden=(0, 2)) for i in range(3)]
    assert radar(codings=events).scores["logic"] == 40.0


def test_logic_skips_items_without_hidden_counts() -> None:
    events = [coding(f"task:{i}", 4, hidden=(None, None)) for i in range(5)]
    r = radar(codings=events)
    assert r.scores["logic"] is None and r.evidence_counts["logic"]["have"] == 0
    assert r.scores["accuracy"] == 100.0  # the same events still count for accuracy


# ---- theory ----------------------------------------------------------------------------------------
def test_theory_scales_by_concept_coverage() -> None:
    items = [item(f"c{i % 3}") for i in range(10)] + [item("x", False, "recall") for _ in range(5)]
    r = radar([quiz(0, 100, 15, items)])
    assert r.scores["theory"] == 37.5  # 100 % correct * min(1, 3 / 8)
    assert r.evidence_counts["theory"] == {
        "have": 10,
        "need": 10,
        "unit": "conceptual questions",
        "concepts_have": 3,
        "concepts_need": 3,
    }


def test_theory_full_coverage_and_difficulty_weights() -> None:
    items = [item(f"c{i}", False, difficulty="advanced") for i in range(4)] + [
        item(f"c{i}", True, difficulty="beginner") for i in range(4, 10)
    ]
    r = radar([quiz(0, 60, 10, items)])  # 10 concepts (full coverage); weighted 6 / (6 + 4 * 1.5) = 0.5
    assert r.scores["theory"] == 50.0


def test_theory_needs_three_concepts_and_ten_questions() -> None:
    two_concepts = radar([quiz(0, 100, 10, [item(f"c{i % 2}") for i in range(10)])])
    assert two_concepts.scores["theory"] is None and two_concepts.evidence_counts["theory"]["concepts_have"] == 2
    nine = radar([quiz(0, 100, 9, [item(f"c{i % 3}") for i in range(9)])])
    assert nine.scores["theory"] is None


# ---- speed -----------------------------------------------------------------------------------------
def test_speed_rewards_only_correct_work() -> None:
    fast = radar([quiz(0, 100, 10, active=300) for _ in range(5)])
    assert fast.scores["speed"] == 100.0  # expected 600 s, took 300 s: capped at 100
    slow = radar([quiz(0, 100, 10, active=1200) for _ in range(5)])
    assert slow.scores["speed"] == 50.0
    wrong = radar([quiz(0, 100, 10, active=300) for _ in range(4)] + [quiz(0, 60, 10, active=10)])
    assert wrong.scores["speed"] is None and wrong.evidence_counts["speed"]["have"] == 4  # fast but wrong adds nothing


def test_speed_counts_coding_tasks_by_difficulty() -> None:
    events = [coding(f"task:{i}", 4, active=600) for i in range(5)]  # beginner: expected 600 s
    assert radar(codings=events).scores["speed"] == 100.0


# ---- languages and concept states -------------------------------------------------------------------
def _language_fixture() -> list[dict[str, Any]]:
    return [
        coding("task:1", 4, days_ago=5, topic="loops"),
        coding("task:2", 4, days_ago=1, topic="loops"),
        coding("task:3", 4, topic="lists"),
        coding("task:4", 2, topic="strings"),
        coding("task:5", 1, topic="arrays"),
        coding("task:6", 0, topic="functions"),
    ]


def test_languages_score_from_breadth_and_depth() -> None:
    r = radar(codings=_language_fixture())
    # breadth (1 + 1 + 0.4 * 3) / 40 = 0.08; depth 3 of 3 attempts on strong concepts = 1.0; 100 * (0.6*0.08 + 0.4)
    assert r.scores["languages"] == 44.8
    assert r.evidence_counts["languages"]["have"] == 5
    assert r.evidence_counts["languages"]["by_language"] == {"python": 44.8}
    states = {s["concept"]: s["state"] for s in r.concept_states}
    assert states == {
        "loops": "mastered",
        "lists": "demonstrated",
        "strings": "attempted",
        "arrays": "attempted",
        "functions": "attempted",
    }


def test_languages_below_five_concepts_has_no_score_but_keeps_the_breakdown() -> None:
    r = radar(codings=_language_fixture()[:3])
    assert r.scores["languages"] is None
    assert r.evidence_counts["languages"]["by_language"] == {"python": 43.0}  # 100 * (0.6 * 2/40 + 0.4 * 1)
    assert r.evidence_counts["languages"]["have"] == 2


def test_concept_state_transitions() -> None:
    def state(events: list[dict[str, Any]]) -> str:
        return analysis.concept_states([a for a in (analysis.parse_coding(e) for e in events) if a])[0].state

    assert state([coding("task:1", 1)]) == "attempted"
    assert state([coding("task:1", 1, attempt=1), coding("task:1", 4, attempt=2)]) == "demonstrated"
    assert state([coding("task:1", 4), coding("task:2", 4)]) == "demonstrated"  # same day: not yet mastered
    assert state([coding("task:1", 4, days_ago=3), coding("task:2", 4)]) == "mastered"


def test_unknown_language_or_missing_topic_makes_no_concept() -> None:
    assert radar(codings=[coding("task:1", 4, language="ruby")]).concept_states == []
    assert radar(codings=[coding("task:1", 4, topic=None)]).concept_states == []


# ---- robustness ------------------------------------------------------------------------------------
def test_items_with_missing_keys_are_skipped() -> None:
    bad_quiz = quiz()
    del bad_quiz["payload"]["percent"]
    bad_coding = coding("task:1", 4)
    del bad_coding["payload"]["total_tests"]
    assert analysis.parse_quiz(bad_quiz) is None and analysis.parse_coding(bad_coding) is None
    assert analysis.parse_quiz({"occurred_at": "not a date", "payload": quiz()["payload"]}) is None
    q = analysis.parse_quiz(quiz(items=[item("a"), {"topic": "b", "type": "conceptual", "correct": "yes"}]))
    assert q is not None and len(q.items) == 1


def test_concept_names_are_normalised() -> None:
    assert analysis.normalize_concept("  For Loops! ") == "loops"
    assert analysis.normalize_concept("Binary   Search") == "binary search"
    assert analysis.normalize_concept("") is None and analysis.normalize_concept(5) is None


def test_radar_is_deterministic_and_has_exactly_the_five_axes() -> None:
    inputs = {"quizzes": [quiz(i, 70 + i, 10, [item(f"c{i}")]) for i in range(6)], "codings": _language_fixture()}
    a, b = compute_radar(inputs, NOW), compute_radar(inputs, NOW)
    assert a == b
    assert set(a.scores) == set(analysis.DIMENSIONS) == set(a.evidence_counts)
    assert all(v is None or 0 <= v <= 100 for v in a.scores.values())


def test_empty_history_gives_all_null_scores() -> None:
    r = radar()
    assert r.scores == {k: None for k in analysis.DIMENSIONS} and r.concept_states == []


def test_no_gemini_anywhere_in_the_module() -> None:
    src = inspect.getsource(analysis).lower()
    assert "genai" not in src and "gemini" not in src.split('"""', 2)[2]
    assert METHODOLOGY_VERSION == 1


# ---- snapshots -------------------------------------------------------------------------------------
def test_significant_change_rules() -> None:
    latest = {"scores": {"theory": 50.0, "logic": None, "languages": None, "accuracy": 70.0, "speed": None}}
    same = {"theory": 55.0, "logic": None, "languages": None, "accuracy": 70.0, "speed": None}
    assert not significant_change(latest, same)
    assert significant_change(latest, {**same, "theory": 61.0})  # 11 points
    assert significant_change(latest, {**same, "logic": 40.0})  # an axis appears
    assert significant_change(latest, {**same, "accuracy": None})  # an axis disappears
    assert not significant_change(None, same)


async def test_recompute_stores_states_and_snapshot_without_gemini() -> None:
    inputs = {
        "quizzes": [quiz(0, 90) for _ in range(5)],
        "codings": _language_fixture(),
        "latest": {
            "taken_at": NOW.isoformat(),
            "methodology_version": 1,
            "scores": {"theory": None, "logic": None, "languages": None, "accuracy": 50.0, "speed": None},
        },
    }
    db = FakeDB(radar_inputs=inputs, replace_concept_states=5, save_radar_snapshot={"action": "inserted"})
    result = await analysis._recompute(db, "user-1", NOW)  # type: ignore[arg-type]
    assert [n for n, _ in db.calls] == ["radar_inputs", "replace_concept_states", "save_radar_snapshot"]
    snap = db.called("save_radar_snapshot")[0]
    assert snap["p_version"] == METHODOLOGY_VERSION and snap["p_scores"] == result.scores
    assert snap["p_force_new"] is True  # accuracy moved 50 -> 90 and languages appeared
    assert len(db.called("replace_concept_states")[0]["p_states"]) == 5
    assert all(p["p_user"] == "user-1" for _, p in db.calls)  # every query carries the user id
