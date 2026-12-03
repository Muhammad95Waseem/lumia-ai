"""Gemini output schema for Tutor Insights. Flat and small (TD 7.4); a separate class from the wire models."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field

Observation = Annotated[str, Field(min_length=1, max_length=280)]


class InsightOut(BaseModel):
    observations: list[Observation] = Field(min_length=1, max_length=2)
    action: Literal["practice_topic", "continue_course", "review_concept", "take_quiz", "none"] = "none"
    topic: str = Field(default="", max_length=100)  # empty when the action needs none
    course_ref: int = Field(default=0, ge=0, le=20)  # 1-based reference into the course list; 0 = none
    dimension: Literal["theory", "logic", "languages", "accuracy", "speed", "none"] = "none"
