"""Gemini output schemas for quiz authoring and verification (TD 7.4).

Flat and small on purpose (gate IG-4 checks each against the real API). They are separate from the wire models
and from `services.authored`; `practice.py` converts a validated `GenQuiz` into an `AuthoredQuiz`.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.common import Difficulty

OptionId = Literal["a", "b", "c", "d"]
QuestionType = Literal["recall", "conceptual", "application"]


def _same_text(text: str) -> str:
    return " ".join(text.lower().split())


class GenQuestion(BaseModel):
    prompt: str = Field(min_length=1, max_length=800)
    option_a: str = Field(min_length=1, max_length=300)
    option_b: str = Field(min_length=1, max_length=300)
    option_c: str = Field(min_length=1, max_length=300)
    option_d: str = Field(min_length=1, max_length=300)
    correct: OptionId  # exactly one correct option by construction
    explanation: str = Field(min_length=1, max_length=800)
    topic: str = Field(min_length=1, max_length=80)
    qtype: QuestionType
    difficulty: Difficulty

    def option_texts(self) -> list[str]:
        return [self.option_a, self.option_b, self.option_c, self.option_d]

    @model_validator(mode="after")
    def _options_are_distinct(self) -> GenQuestion:
        if len({_same_text(o) for o in self.option_texts()}) != 4:
            raise ValueError("the four options must be different from each other")
        return self


class GenQuiz(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    questions: list[GenQuestion] = Field(min_length=1, max_length=50)


class VerifyAnswer(BaseModel):
    """The reviewer's independent judgement of one question; it never sees the author's key."""

    number: int = Field(ge=1, le=50)  # 1-based position in the question list that was sent
    best: OptionId
    defensible: list[OptionId] = Field(min_length=1, max_length=4)  # every option an expert could defend as correct
    issue: str = Field(default="", max_length=300)


class VerifyQuiz(BaseModel):
    answers: list[VerifyAnswer] = Field(min_length=1, max_length=50)
