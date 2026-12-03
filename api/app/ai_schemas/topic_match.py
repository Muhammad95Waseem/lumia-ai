"""Gemini output for topic matching (TD 7.4): flat and small, separate from the wire models."""

from pydantic import BaseModel, Field


class TopicMatch(BaseModel):
    tag: int = Field(ge=0, le=49)  # index of the activity tag in the prompt
    topic: int = Field(ge=-1, le=999)  # index of the user's topic in the prompt, -1 when nothing fits
    confidence: float = Field(ge=0, le=1)
    basis: str = Field(max_length=200)


class TopicMatchResult(BaseModel):
    matches: list[TopicMatch] = Field(max_length=50)
