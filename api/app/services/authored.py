"""Internal models for AI-authored practice content.

GIVEN FILE. They hold answer keys, hidden tests and reference solutions, so they are NEVER returned by an
endpoint or logged. Used by `app/services/practice.py` (quiz and sandbox agent) and by the course steps.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import Difficulty, Language


class AuthoredQuestion(BaseModel):
    prompt: str
    options: list[str] = Field(min_length=4, max_length=4)  # exactly four, distinct
    correct_index: int = Field(ge=0, le=3)
    explanation: str
    topic: str
    qtype: Literal["recall", "conceptual", "application"]
    difficulty: Difficulty


class AuthoredQuiz(BaseModel):
    title: str
    questions: list[AuthoredQuestion] = Field(min_length=1, max_length=50)


class AuthoredTest(BaseModel):
    input: str
    expected: str
    visible: bool
    compare: Literal["exact", "float", "unordered"] = "exact"
    tolerance: float | None = None


class AuthoredTask(BaseModel):
    title: str
    statement_md: str
    language: Language
    starter_code: str
    tests: list[AuthoredTest]  # 3 visible + at least 2 hidden
    reference_solution: str
    topic: str
    difficulty: Difficulty
