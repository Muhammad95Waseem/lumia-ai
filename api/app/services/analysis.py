"""Deterministic skill radar (PRD ANL-R3, ANL-R4, ANL-R5; PP-4). No Gemini, no randomness.

Every constant and formula of the radar lives in this module. Change a formula or a constant and you must raise
``METHODOLOGY_VERSION``: a snapshot stores the version it was computed with, and the first recompute after a bump adds a
new snapshot row instead of rewriting the old one (``save_radar_snapshot``).

METHODOLOGY_VERSION 1 (inputs are the payload keys of SD2, read from ``learning_events``; an item with a missing key
is skipped, never guessed):

* Recency: every item weighs ``0.5 ** (age_days / HALF_LIFE_DAYS)`` (30-day half-life).
* Difficulty weights: beginner 1.0, intermediate 1.25, advanced 1.5; an unknown difficulty counts as intermediate
  (course tasks carry no difficulty).
* Accuracy (min 5 scored items = quiz attempts + coding tasks): recency-weighted mean of quiz percentages, and of
  ``100 * (0.5 * first-submission pass ratio + 0.5 * final pass ratio)`` per coding task; the two parts are averaged
  when both exist.
* Logic (min 3 coding tasks with hidden-test counts): per task ``100 * (0.6 * final pass ratio + 0.2 * hidden
  (edge) pass ratio + 0.2 * efficiency)`` with ``efficiency = 1 / (1 + 0.25 * extra attempts)``; a task with a
  shortcut (hint level 4, solution viewed) or a hardcoding pattern (every visible test passes, no hidden test
  passes) is capped at 40. Weighted by difficulty and recency.
* Theory (min 10 conceptual questions across at least 3 concepts): difficulty- and recency-weighted correctness of
  the questions tagged ``conceptual``, multiplied by ``min(1, distinct concepts / 8)``.
* Languages (min 5 concepts at ``attempted`` or better): per language
  ``100 * (0.6 * breadth + 0.4 * depth)``, breadth = sum of concept state weights / CATALOG_SIZE (capped at 1),
  depth = passed attempts / attempts over the concepts that are ``demonstrated`` or ``mastered``. The overall score is
  the mean over languages weighted by the number of tasks in each. Only coding events carry a language (SD2), so
  quizzes do not feed this dimension.
* Speed (min 5 timed correct activities): only activities with at least 70 % correct count; score
  ``100 * min(1, expected time / active time)``. Expected: 60 s per quiz question; 10 / 20 / 40 minutes for a
  beginner / intermediate / advanced coding task. A fast wrong answer contributes nothing.
* Concept states: ``attempted`` after any coding attempt on the concept, ``demonstrated`` after a passing task,
  ``mastered`` after passing at least 2 different tasks on at least 2 different days. ``unseen`` (reading
  exposure) is not produced: no reading event carries a language (PARTIAL).
* A dimension below its minimum evidence has the score ``None``; the UI shows "Not enough data yet".
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any, Final, cast

if TYPE_CHECKING:
    from supabase import AsyncClient

METHODOLOGY_VERSION: Final = 1

HALF_LIFE_DAYS: Final = 30.0
DIMENSIONS: Final = ("theory", "logic", "languages", "accuracy", "speed")
MIN_EVIDENCE: Final = {"accuracy": 5, "logic": 3, "theory": 10, "languages": 5, "speed": 5}
THEORY_MIN_CONCEPTS: Final = 3
THEORY_COVERAGE_CONCEPTS: Final = 8
DIFFICULTY_WEIGHT: Final = {"beginner": 1.0, "intermediate": 1.25, "advanced": 1.5}
DEFAULT_DIFFICULTY: Final = "intermediate"
SHORTCUT_CAP: Final = 40.0
EFFICIENCY_PENALTY: Final = 0.25
SPEED_MIN_CORRECT: Final = 0.70
QUIZ_SECONDS_PER_QUESTION: Final = 60
CODING_EXPECTED_SECONDS: Final = {"beginner": 600, "intermediate": 1200, "advanced": 2400}
CATALOG_SIZE: Final = 40
CONCEPT_STATE_WEIGHT: Final = {"unseen": 0.0, "attempted": 0.4, "demonstrated": 1.0, "mastered": 1.0}
MASTERY_MIN_TASKS: Final = 2
MASTERY_MIN_DAYS: Final = 2
SIGNIFICANT_CHANGE: Final = 10.0  # points on one axis that start a new snapshot row
LANGUAGES: Final = ("python", "cpp", "java")
_DIFFICULTIES: Final = tuple(DIFFICULTY_WEIGHT)

_CONCEPT_ALIASES: Final = {
    "for loop": "loops",
    "for loops": "loops",
    "while loop": "loops",
    "while loops": "loops",
    "loop": "loops",
    "list": "lists",
    "array": "arrays",
    "function": "functions",
    "class": "classes",
    "string": "strings",
    "dictionary": "dictionaries",
    "dict": "dictionaries",
    "pointer": "pointers",
    "variable": "variables",
}


# ---- small, defensive readers ------------------------------------------------------------------
def as_number(v: object) -> float | None:
    """A JSON number as float; booleans and everything else are None."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return float(v)


_num = as_number


def _int(v: object) -> int | None:
    n = as_number(v)
    return None if n is None else int(n)


def _difficulty(v: object) -> str | None:
    return v if isinstance(v, str) and v in _DIFFICULTIES else None


def normalize_concept(raw: object) -> str | None:
    """Lower-case, punctuation-free concept key (max 60 characters), with a few plural/alias merges."""
    if not isinstance(raw, str):
        return None
    s = " ".join(re.sub(r"[^a-z0-9+# ]+", " ", raw.lower()).split())[:60]
    return _CONCEPT_ALIASES.get(s, s) or None


def _when(event: Mapping[str, Any]) -> datetime | None:
    raw = event.get("occurred_at")
    if not isinstance(raw, str):
        return None
    try:
        at = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def _day(event: Mapping[str, Any], at: datetime) -> str:
    raw = event.get("local_date")
    if isinstance(raw, str):
        try:
            return date.fromisoformat(raw[:10]).isoformat()
        except ValueError:
            pass
    return at.astimezone(UTC).date().isoformat()


def recency_weight(at: datetime, now: datetime) -> float:
    age_days = max(0.0, (now - at).total_seconds() / 86400.0)
    return float(0.5 ** (age_days / HALF_LIFE_DAYS))


def _weighted_mean(pairs: Iterable[tuple[float, float]]) -> float | None:
    total = weight = 0.0
    for value, w in pairs:
        total += value * w
        weight += w
    return None if weight <= 0 else total / weight


def _score(v: float | None) -> float | None:
    return None if v is None else round(max(0.0, min(100.0, v)), 1)


# ---- parsed evidence ----------------------------------------------------------------------------
@dataclass(frozen=True)
class QuizItem:
    topic: str | None
    type: str | None
    difficulty: str | None
    correct: bool


@dataclass(frozen=True)
class QuizAttempt:
    at: datetime
    percent: float
    correct: int
    total: int
    difficulty: str | None
    active_seconds: int | None
    items: tuple[QuizItem, ...]
    per_topic: dict[str, tuple[int, int]] = field(default_factory=dict)


@dataclass(frozen=True)
class CodingAttempt:
    at: datetime
    day: str
    ref_key: str
    passed_tests: int
    total_tests: int
    passed: bool
    visible_passed: int | None
    visible_total: int | None
    hidden_passed: int | None
    hidden_total: int | None
    language: str | None
    difficulty: str | None
    topic: str | None
    attempt_number: int | None
    active_seconds: int | None
    shortcut: bool

    @property
    def ratio(self) -> float:
        return self.passed_tests / self.total_tests


@dataclass(frozen=True)
class CodingTask:
    """All submissions of one task, oldest first."""

    ref_key: str
    attempts: tuple[CodingAttempt, ...]

    @property
    def first(self) -> CodingAttempt:
        return self.attempts[0]

    @property
    def final(self) -> CodingAttempt:
        return self.attempts[-1]

    @property
    def extra_attempts(self) -> int:
        return max(len(self.attempts), self.final.attempt_number or 0) - 1

    @property
    def difficulty(self) -> str:
        for a in reversed(self.attempts):
            if a.difficulty:
                return a.difficulty
        return DEFAULT_DIFFICULTY

    @property
    def shortcut(self) -> bool:
        if any(a.shortcut for a in self.attempts):
            return True
        f = self.final
        hardcoded = (
            f.visible_total is not None
            and f.visible_total > 0
            and f.visible_passed == f.visible_total
            and f.hidden_total is not None
            and f.hidden_total > 0
            and f.hidden_passed == 0
        )
        return bool(hardcoded)


def _item(raw: object) -> QuizItem | None:
    if not isinstance(raw, dict) or not isinstance(raw.get("correct"), bool):
        return None
    t = raw.get("type")
    return QuizItem(
        normalize_concept(raw.get("topic")),
        t if isinstance(t, str) else None,
        _difficulty(raw.get("difficulty")),
        bool(raw["correct"]),
    )


def parse_quiz(event: Mapping[str, Any]) -> QuizAttempt | None:
    """A quiz_submitted event -> QuizAttempt, or None when a required key (percent, correct, total) is missing."""
    p, at = event.get("payload"), _when(event)
    if not isinstance(p, dict) or at is None:
        return None
    percent, correct, total = _num(p.get("percent")), _int(p.get("correct")), _int(p.get("total"))
    if percent is None or correct is None or total is None or total <= 0:
        return None
    raw_items = p.get("items")
    items = tuple(i for i in (_item(x) for x in (raw_items if isinstance(raw_items, list) else [])) if i)
    per_topic: dict[str, tuple[int, int]] = {}
    raw_pt = p.get("per_topic")
    if isinstance(raw_pt, dict):
        for k, v in raw_pt.items():
            if (
                isinstance(v, list)
                and len(v) == 2
                and (c := _int(v[0])) is not None
                and (n := _int(v[1])) is not None
                and n > 0
            ):
                per_topic[str(k)] = (c, n)
    return QuizAttempt(
        at,
        max(0.0, min(100.0, percent)),
        correct,
        total,
        _difficulty(p.get("difficulty")),
        _int(p.get("active_seconds")),
        items,
        per_topic,
    )


def parse_coding(event: Mapping[str, Any]) -> CodingAttempt | None:
    """A coding_submitted event -> CodingAttempt, or None when passed_tests / total_tests is missing."""
    p, at = event.get("payload"), _when(event)
    if not isinstance(p, dict) or at is None:
        return None
    passed_tests, total_tests = _int(p.get("passed_tests")), _int(p.get("total_tests"))
    if passed_tests is None or total_tests is None or total_tests <= 0:
        return None
    lang = p.get("language")
    passed = p.get("passed")
    return CodingAttempt(
        at=at,
        day=_day(event, at),
        ref_key=str(event.get("ref_key") or ""),
        passed_tests=max(0, min(passed_tests, total_tests)),
        total_tests=total_tests,
        passed=passed if isinstance(passed, bool) else passed_tests == total_tests,
        visible_passed=_int(p.get("visible_passed")),
        visible_total=_int(p.get("visible_total")),
        hidden_passed=_int(p.get("hidden_passed")),
        hidden_total=_int(p.get("hidden_total")),
        language=lang if isinstance(lang, str) and lang in LANGUAGES else None,
        difficulty=_difficulty(p.get("difficulty")),
        topic=normalize_concept(p.get("topic")),
        attempt_number=_int(p.get("attempt_number")),
        active_seconds=_int(p.get("active_seconds")),
        shortcut=p.get("shortcut") is True,
    )


def group_tasks(attempts: Iterable[CodingAttempt]) -> list[CodingTask]:
    by_key: dict[str, list[CodingAttempt]] = defaultdict(list)
    for a in attempts:
        by_key[a.ref_key].append(a)
    return [CodingTask(k, tuple(sorted(v, key=lambda a: (a.at, a.attempt_number or 0)))) for k, v in by_key.items()]


# ---- the five dimensions ----------------------------------------------------------------------
def _count(have: int, key: str, unit: str) -> dict[str, Any]:
    return {"have": have, "need": MIN_EVIDENCE[key], "unit": unit}


def accuracy(quizzes: list[QuizAttempt], tasks: list[CodingTask], now: datetime) -> tuple[float | None, dict[str, Any]]:
    scored = len(quizzes) + len(tasks)
    counts = _count(scored, "accuracy", "scored items")
    q = _weighted_mean((a.percent, recency_weight(a.at, now)) for a in quizzes)
    c = _weighted_mean(
        (100.0 * (0.5 * t.first.ratio + 0.5 * t.final.ratio), recency_weight(t.final.at, now)) for t in tasks
    )
    if q is not None and c is not None:
        value: float | None = 0.5 * q + 0.5 * c
    else:
        value = q if q is not None else c
    return (_score(value) if scored >= MIN_EVIDENCE["accuracy"] else None), counts


def logic(tasks: list[CodingTask], now: datetime) -> tuple[float | None, dict[str, Any]]:
    pairs: list[tuple[float, float]] = []
    usable = 0
    for t in tasks:
        f = t.final
        if not f.hidden_total or f.hidden_passed is None:
            continue  # no hidden-test counts: the item is skipped for Logic (SD2)
        usable += 1
        efficiency = 1.0 / (1.0 + EFFICIENCY_PENALTY * t.extra_attempts)
        s = 100.0 * (0.6 * f.ratio + 0.2 * (f.hidden_passed / f.hidden_total) + 0.2 * efficiency)
        if t.shortcut:
            s = min(s, SHORTCUT_CAP)
        pairs.append((s, DIFFICULTY_WEIGHT[t.difficulty] * recency_weight(f.at, now)))
    counts = _count(usable, "logic", "coding tasks")
    return (_score(_weighted_mean(pairs)) if usable >= MIN_EVIDENCE["logic"] else None), counts


def theory(quizzes: list[QuizAttempt], now: datetime) -> tuple[float | None, dict[str, Any]]:
    pairs: list[tuple[float, float]] = []
    concepts: set[str] = set()
    for a in quizzes:
        for i in a.items:
            if i.type != "conceptual":
                continue
            if i.topic:
                concepts.add(i.topic)
            w = DIFFICULTY_WEIGHT[i.difficulty or a.difficulty or DEFAULT_DIFFICULTY] * recency_weight(a.at, now)
            pairs.append((1.0 if i.correct else 0.0, w))
    counts = _count(len(pairs), "theory", "conceptual questions")
    counts.update({"concepts_have": len(concepts), "concepts_need": THEORY_MIN_CONCEPTS})
    base = _weighted_mean(pairs)
    if base is None or len(pairs) < MIN_EVIDENCE["theory"] or len(concepts) < THEORY_MIN_CONCEPTS:
        return None, counts
    coverage = min(1.0, len(concepts) / THEORY_COVERAGE_CONCEPTS)
    return _score(100.0 * base * coverage), counts


@dataclass(frozen=True)
class ConceptState:
    language: str
    concept: str
    state: str
    attempts: int
    passed_attempts: int
    tasks: int
    passed_tasks: int
    days: int

    def as_row(self) -> dict[str, Any]:
        return {
            "language": self.language,
            "concept": self.concept,
            "state": self.state,
            "success_stats": {
                "attempts": self.attempts,
                "passed_attempts": self.passed_attempts,
                "tasks": self.tasks,
                "passed_tasks": self.passed_tasks,
                "days": self.days,
            },
        }


def concept_states(attempts: list[CodingAttempt]) -> list[ConceptState]:
    groups: dict[tuple[str, str], list[CodingAttempt]] = defaultdict(list)
    for a in attempts:
        if a.language and a.topic:
            groups[(a.language, a.topic)].append(a)
    out: list[ConceptState] = []
    for (language, concept), rows in sorted(groups.items()):
        passed = [a for a in rows if a.passed]
        passed_tasks = {a.ref_key for a in passed}
        days = {a.day for a in passed}
        if len(passed_tasks) >= MASTERY_MIN_TASKS and len(days) >= MASTERY_MIN_DAYS:
            state = "mastered"
        elif passed:
            state = "demonstrated"
        else:
            state = "attempted"
        out.append(
            ConceptState(
                language,
                concept,
                state,
                len(rows),
                len(passed),
                len({a.ref_key for a in rows}),
                len(passed_tasks),
                len(days),
            )
        )
    return out


def languages(states: list[ConceptState]) -> tuple[float | None, dict[str, Any]]:
    by_lang: dict[str, list[ConceptState]] = defaultdict(list)
    for s in states:
        by_lang[s.language].append(s)
    per_language: dict[str, float] = {}
    weights: dict[str, int] = {}
    for lang, rows in by_lang.items():
        breadth = min(1.0, sum(CONCEPT_STATE_WEIGHT[r.state] for r in rows) / CATALOG_SIZE)
        strong = [r for r in rows if r.state in ("demonstrated", "mastered")]
        attempts = sum(r.attempts for r in strong)
        depth = sum(r.passed_attempts for r in strong) / attempts if attempts else 0.0
        per_language[lang] = 100.0 * (0.6 * breadth + 0.4 * depth)
        weights[lang] = sum(r.tasks for r in rows)
    counts = _count(len(states), "languages", "concepts")
    counts["by_language"] = {k: round(v, 1) for k, v in sorted(per_language.items())}
    value = _weighted_mean((per_language[k], float(weights[k])) for k in per_language)
    return (_score(value) if len(states) >= MIN_EVIDENCE["languages"] else None), counts


def speed(quizzes: list[QuizAttempt], tasks: list[CodingTask], now: datetime) -> tuple[float | None, dict[str, Any]]:
    pairs: list[tuple[float, float]] = []
    for a in quizzes:
        if a.percent >= SPEED_MIN_CORRECT * 100 and a.active_seconds and a.active_seconds > 0:
            expected = QUIZ_SECONDS_PER_QUESTION * a.total
            pairs.append((100.0 * min(1.0, expected / a.active_seconds), recency_weight(a.at, now)))
    for t in tasks:
        f = t.final
        if f.ratio >= SPEED_MIN_CORRECT and f.active_seconds and f.active_seconds > 0:
            expected = CODING_EXPECTED_SECONDS[t.difficulty]
            pairs.append((100.0 * min(1.0, expected / f.active_seconds), recency_weight(f.at, now)))
    counts = _count(len(pairs), "speed", "timed correct activities")
    return (_score(_weighted_mean(pairs)) if len(pairs) >= MIN_EVIDENCE["speed"] else None), counts


# ---- orchestration ----------------------------------------------------------------------------
@dataclass(frozen=True)
class RadarResult:
    scores: dict[str, float | None]
    evidence_counts: dict[str, dict[str, Any]]
    concept_states: list[dict[str, Any]]


def compute_radar(inputs: Mapping[str, Any], now: datetime) -> RadarResult:
    """Pure function of the stored events: the same inputs and ``now`` always give the same radar."""
    raw_q = inputs.get("quizzes")
    raw_c = inputs.get("codings")
    quizzes = [q for q in (parse_quiz(e) for e in (raw_q if isinstance(raw_q, list) else [])) if q]
    codings = [c for c in (parse_coding(e) for e in (raw_c if isinstance(raw_c, list) else [])) if c]
    tasks = group_tasks(codings)
    states = concept_states(codings)

    scores: dict[str, float | None] = {}
    counts: dict[str, dict[str, Any]] = {}
    scores["theory"], counts["theory"] = theory(quizzes, now)
    scores["logic"], counts["logic"] = logic(tasks, now)
    scores["languages"], counts["languages"] = languages(states)
    scores["accuracy"], counts["accuracy"] = accuracy(quizzes, tasks, now)
    scores["speed"], counts["speed"] = speed(quizzes, tasks, now)
    return RadarResult(scores, counts, [s.as_row() for s in states])


def significant_change(latest: Mapping[str, Any] | None, scores: Mapping[str, float | None]) -> bool:
    """True when an axis moved by 10 points or more, or appeared / disappeared, since the latest snapshot."""
    if not latest or not isinstance(latest.get("scores"), dict):
        return False
    old = cast(dict[str, Any], latest["scores"])
    for key in DIMENSIONS:
        a, b = _num(old.get(key)), scores.get(key)
        if (a is None) != (b is None):
            return True
        if a is not None and b is not None and abs(a - b) >= SIGNIFICANT_CHANGE:
            return True
    return False


async def recompute_radar(db: AsyncClient, user_id: str) -> None:
    """Rebuild the user's concept states and latest radar snapshot from their events (idempotent)."""
    await _recompute(db, user_id, datetime.now(UTC))


async def _recompute(db: AsyncClient, user_id: str, now: datetime) -> RadarResult:
    res = await db.rpc("radar_inputs", {"p_user": user_id}).execute()
    inputs = cast(dict[str, Any], res.data or {})
    result = compute_radar(inputs, now)
    latest = inputs.get("latest")
    force_new = significant_change(latest if isinstance(latest, dict) else None, result.scores)
    await db.rpc("replace_concept_states", {"p_user": user_id, "p_states": result.concept_states}).execute()
    await db.rpc(
        "save_radar_snapshot",
        {
            "p_user": user_id,
            "p_version": METHODOLOGY_VERSION,
            "p_scores": result.scores,
            "p_counts": result.evidence_counts,
            "p_force_new": force_new,
        },
    ).execute()
    return result
