"""Gemini output schemas for chat helpers. Flat and small (TD 7.4); never returned to the client."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ChatParamsOut(BaseModel):
    """Generation parameters read from a prompt while a mode is on (CHAT-11). Empty / 0 / "none" = not stated."""

    topic: str = Field(default="", max_length=300)
    question_count: int = Field(default=0, ge=0, le=50)
    difficulty: Literal["beginner", "intermediate", "advanced", "none"] = "none"
    language: Literal["python", "cpp", "java", "none"] = "none"
    level: str = Field(default="", max_length=60)
    goals: str = Field(default="", max_length=500)


class SummaryOut(BaseModel):
    summary: str = Field(min_length=1, max_length=3000)


class TitleOut(BaseModel):
    title: str = Field(min_length=1, max_length=60)
