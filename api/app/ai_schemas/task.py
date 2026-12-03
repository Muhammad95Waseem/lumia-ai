"""Gemini output schemas for coding-task authoring and hints (TD 7.4). Flat, small, separate from wire models.

A task has at most 8 tests (3 visible, up to 5 hidden): the whole job is limited to 60 s (SBX-17), so more tests
could not all run at their per-test limits.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.common import Difficulty, Language

VISIBLE_TESTS = 3
MIN_HIDDEN_TESTS = 2
MAX_TESTS = 8


class GenTest(BaseModel):
    input: str = Field(max_length=4000)  # standard input; may be empty
    expected: str = Field(min_length=1, max_length=4000)
    visible: bool
    compare: Literal["exact", "float", "unordered"]
    tolerance: float = Field(ge=0, le=1)  # 0 means the default tolerance


class GenTask(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    statement_md: str = Field(min_length=1, max_length=5000)
    language: Language
    starter_code: str = Field(min_length=1, max_length=6000)
    tests: list[GenTest] = Field(min_length=VISIBLE_TESTS + MIN_HIDDEN_TESTS, max_length=MAX_TESTS)
    reference_solution: str = Field(min_length=1, max_length=8000)
    topic: str = Field(min_length=1, max_length=80)
    difficulty: Difficulty

    @model_validator(mode="after")
    def _three_visible_and_two_hidden(self) -> GenTask:
        visible = sum(1 for t in self.tests if t.visible)
        if visible != VISIBLE_TESTS:
            raise ValueError(f"exactly {VISIBLE_TESTS} tests must be visible, found {visible}")
        if len(self.tests) - visible < MIN_HIDDEN_TESTS:
            raise ValueError(f"at least {MIN_HIDDEN_TESTS} tests must be hidden")
        return self


class GenHint(BaseModel):
    text: str = Field(min_length=1, max_length=1500)
