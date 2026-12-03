"""Gemini output schemas for course generation (outline and one module's readings). Flat enough for Gemini's
structured output (TD 7.4); the rules that matter (counts, order, safety) are checked in code in steps/courses.py."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field


class OutlineActivity(BaseModel):
    type: Literal["reading", "coding", "quiz"]
    title: str = Field(min_length=3, max_length=120)
    required: bool = True
    language: Literal["python", "cpp", "java", "none"] = "none"  # coding tasks only
    minutes: int = Field(default=0, ge=0, le=30)  # readings only; 0 = unknown


class OutlineModule(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    activities: list[OutlineActivity] = Field(min_length=1, max_length=6)


class CourseOutlineOut(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    description: str = Field(min_length=10, max_length=600)
    objectives: list[Annotated[str, Field(min_length=3, max_length=160)]] = Field(min_length=3, max_length=6)
    modules: list[OutlineModule] = Field(min_length=1, max_length=5)


class ReadingOut(BaseModel):
    markdown: str = Field(min_length=300, max_length=7000)


class ModuleReadingsOut(BaseModel):
    readings: list[ReadingOut] = Field(min_length=1, max_length=6)
