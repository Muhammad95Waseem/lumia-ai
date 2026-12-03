"""Coding sandbox endpoints (PRD 6.4). Hidden tests and reference solutions never appear in any model."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from .common import Difficulty, Language, Verdict, Wire

MAX_SOURCE_BYTES = 100_000


class VisibleTest(Wire):
    index: int
    input: str
    expected: str


class TaskView(Wire):
    id: str
    source: Literal["standalone", "course"]
    title: str
    statement_md: str
    language: Language
    supported_languages: list[Language]
    starter_code: str
    visible_tests: list[VisibleTest]  # exactly 3
    difficulty: Difficulty | None
    hint_level: int  # highest hint level already used, 0..4
    solution_viewed: bool
    submissions: int
    expires_at: datetime | None


class RunRequest(Wire):
    task_id: str
    language: Language
    source: str = Field(min_length=1, max_length=MAX_SOURCE_BYTES)


class SubmitRequest(RunRequest):
    pass


class CaseResult(Wire):
    index: int
    visible: bool
    verdict: Verdict
    time_ms: int
    input: str | None  # only for visible tests
    expected: str | None  # only for visible tests
    actual: str | None  # only for visible tests
    message: str | None  # trimmed error text, no host paths


class RunResult(Wire):
    verdict: Verdict
    passed: int
    total: int
    compile_error: str | None
    tests: list[CaseResult]


class SubmitResult(RunResult):
    attempt_id: str
    submission_number: int
    points_awarded: int
    review_pending: bool
    reflection_prompt: str | None = None


class ReviewRequest(Wire):
    """Starts or retries the AI review of a stored submission. Does not re-run the code. SSE response."""

    attempt_id: str


class HintRequest(Wire):
    task_id: str
    level: int = Field(ge=1, le=4)


class Hint(Wire):
    level: int
    text: str
    next_level: int | None


class SolutionRequest(Wire):
    task_id: str
    confirm: bool


class SolutionView(Wire):
    language: Language
    code: str
    explanation: str
