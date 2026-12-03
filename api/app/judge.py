"""Judging and quiz scoring: pure functions, no I/O (TD 8.3, PRD SBX-9, SBX-10, SBX-27, QZ-10).

The sandbox returns raw outputs; this module compares them with the expected values the server holds.
A platform failure is never a student verdict: an unusable harness result raises 502 `sandbox_error`.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, ClassVar, Literal

from app.errors import AppError
from app.schemas.common import Verdict

DEFAULT_TOLERANCE = 1e-6
MESSAGE_LIMIT = 2000  # characters of compiler or runtime text that may reach a client

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
# An absolute path with at least two segments, not part of a longer word or relative path.
_ABS_PATH = re.compile(r"(?<![\w./-])(?:/[\w.+@-]+){2,}")

# Harness status -> verdict. "ok" is decided by comparison; "runtime_error" may become environment_error.
_STATUS_VERDICT: dict[str, Verdict] = {
    "timeout": "timeout",
    "output_limit": "output_limit",
    "memory": "memory_limit",
    "runtime_error": "runtime_error",
}
# When several tests fail differently, the overall verdict is the first of these that occurred.
_PRIORITY: tuple[Verdict, ...] = (
    "environment_error",
    "runtime_error",
    "timeout",
    "memory_limit",
    "output_limit",
    "wrong_answer",
)


@dataclass(frozen=True)
class HiddenTest:
    input: str
    expected: str
    visible: bool
    compare: Literal["exact", "float", "unordered"] = "exact"
    tolerance: float | None = None


@dataclass(frozen=True)
class TestOutcome:
    __test__: ClassVar[bool] = False  # not a pytest class

    index: int
    visible: bool
    verdict: Verdict
    time_ms: int
    actual: str | None
    stderr: str | None


@dataclass(frozen=True)
class JudgeResult:
    overall: Verdict
    passed: int
    total: int
    visible_passed: int
    visible_total: int
    compile_error: str | None
    outcomes: list[TestOutcome]


@dataclass(frozen=True)
class QuizKey:
    question_id: str
    option_ids: list[str]
    correct_option_id: str
    topic: str | None
    qtype: str | None


@dataclass(frozen=True)
class QuizScore:
    total: int
    correct: int
    incorrect: int  # answered, but wrong
    unanswered: int  # counted as wrong in `percent` (QZ-10)
    percent: float
    per_question: dict[str, bool]
    per_topic: dict[str, tuple[int, int]]
    per_type: dict[str, tuple[int, int]]


def clean_text(text: str, limit: int = MESSAGE_LIMIT) -> str:
    """Untrusted program text made safe to show: no control characters, no host paths, size-capped."""
    text = _CONTROL.sub("", text.replace("\r\n", "\n"))
    text = _ABS_PATH.sub(lambda m: m.group(0).rsplit("/", 1)[-1], text).strip()
    return text if len(text) <= limit else text[:limit].rstrip() + "\n(output trimmed)"


def normalise(text: str) -> list[str]:
    """SBX-10: trailing whitespace per line and trailing blank lines are ignored."""
    lines = [line.rstrip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return lines


def _as_number(token: str) -> float | None:
    if "_" in token:  # float() accepts 1_000; program output never means that
        return None
    try:
        value = float(token)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def _tokens_close(got: str, want: str, tol: float) -> bool:
    a, b = _as_number(got), _as_number(want)
    if a is None or b is None:
        return got == want
    return math.isclose(a, b, rel_tol=tol, abs_tol=tol)


def matches(test: HiddenTest, actual: str) -> bool:
    """Compare program output with the expected output under the task's comparison rule."""
    got, want = normalise(actual), normalise(test.expected)
    if test.compare == "exact":
        return got == want
    if len(got) != len(want):
        return False
    tol = max(test.tolerance if test.tolerance is not None else DEFAULT_TOLERANCE, 0.0)
    for g_line, w_line in zip(got, want, strict=True):
        g, w = g_line.split(), w_line.split()
        if test.compare == "unordered":
            if sorted(g) != sorted(w):
                return False
        elif len(g) != len(w) or not all(_tokens_close(a, b, tol) for a, b in zip(g, w, strict=True)):
            return False
    return True


def _unusable() -> AppError:
    return AppError(502, "sandbox_error", "Code execution returned an unusable result. Please retry.")


def _missing_library(stderr: str) -> bool:
    return "ModuleNotFoundError" in stderr or "No module named" in stderr


def _outcome(index: int, test: HiddenTest, raw: object) -> TestOutcome:
    if not isinstance(raw, dict):
        raise _unusable()
    status, stdout, stderr, time_ms = raw.get("status"), raw.get("stdout"), raw.get("stderr"), raw.get("time_ms")
    if not (isinstance(status, str) and isinstance(stdout, str) and isinstance(stderr, str)):
        raise _unusable()
    if not isinstance(time_ms, int) or isinstance(time_ms, bool):
        raise _unusable()
    verdict: Verdict
    if status == "ok":
        verdict = "passed" if matches(test, stdout) else "wrong_answer"
    elif status == "runtime_error" and _missing_library(stderr):
        verdict = "environment_error"
    elif status in _STATUS_VERDICT:
        verdict = _STATUS_VERDICT[status]
    else:
        raise _unusable()
    return TestOutcome(index, test.visible, verdict, max(time_ms, 0), stdout, clean_text(stderr) or None)


def judge_tests(tests: list[HiddenTest], harness: dict[str, Any]) -> JudgeResult:
    """Verdicts from the harness result. `passed` only when every test ran and matched."""
    if not tests:
        raise AppError(500, "internal_error", "Something went wrong. Please try again.")
    compiled, results = harness.get("compile"), harness.get("results")
    if not isinstance(compiled, dict) or not isinstance(compiled.get("ok"), bool) or not isinstance(results, list):
        raise _unusable()
    visible_total = sum(1 for t in tests if t.visible)
    if not compiled["ok"]:
        message = clean_text(str(compiled.get("output", ""))) or "Compilation failed."
        outcomes = [TestOutcome(i, t.visible, "compilation_error", 0, None, None) for i, t in enumerate(tests)]
        return JudgeResult("compilation_error", 0, len(tests), 0, visible_total, message, outcomes)
    if len(results) != len(tests):  # incomplete results are a platform failure, never a pass or a fail
        raise _unusable()
    outcomes = [_outcome(i, t, r) for i, (t, r) in enumerate(zip(tests, results, strict=True))]
    passed = sum(1 for o in outcomes if o.verdict == "passed")
    visible_passed = sum(1 for o in outcomes if o.visible and o.verdict == "passed")
    failed = {o.verdict for o in outcomes if o.verdict != "passed"}
    overall: Verdict = "passed" if not failed else next((v for v in _PRIORITY if v in failed), "wrong_answer")
    return JudgeResult(overall, passed, len(tests), visible_passed, visible_total, None, outcomes)


def _invalid_answers(message: str) -> AppError:
    field = {"field": "answers", "message": message}
    return AppError(422, "validation_error", "The request is not valid.", fields=[field])


def _tally(counts: dict[str, list[int]], label: str | None, correct: bool) -> None:
    if label is None:
        return
    entry = counts.setdefault(label, [0, 0])
    entry[0] += int(correct)
    entry[1] += 1


def score_quiz(keys: list[QuizKey], answers: Mapping[str, str | None]) -> QuizScore:
    """Deterministic score (QZ-10). Unknown question or option ids, and an empty mapping, give 422."""
    if not keys:
        raise AppError(500, "internal_error", "Something went wrong. Please try again.")
    if not answers:
        raise _invalid_answers("Answers are required.")
    by_id = {k.question_id: k for k in keys}
    for question_id, chosen in answers.items():
        key = by_id.get(question_id)
        if key is None:
            raise _invalid_answers("An answer refers to an unknown question.")
        if chosen is not None and chosen not in key.option_ids:
            raise _invalid_answers("An answer refers to an option that does not exist.")
    per_question = {k.question_id: answers.get(k.question_id) == k.correct_option_id for k in keys}
    topics: dict[str, list[int]] = {}
    types: dict[str, list[int]] = {}
    for k in keys:
        _tally(topics, k.topic, per_question[k.question_id])
        _tally(types, k.qtype, per_question[k.question_id])
    correct = sum(per_question.values())
    unanswered = sum(1 for k in keys if answers.get(k.question_id) is None)
    return QuizScore(
        total=len(keys),
        correct=correct,
        incorrect=len(keys) - correct - unanswered,
        unanswered=unanswered,
        percent=round(correct / len(keys) * 100, 2),
        per_question=per_question,
        per_topic={t: (c[0], c[1]) for t, c in topics.items()},
        per_type={t: (c[0], c[1]) for t, c in types.items()},
    )
