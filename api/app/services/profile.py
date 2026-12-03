"""Derived, text-only personalisation summary for prompts (Contract 5.7, AI-5). No name, email or id."""

import re
from dataclasses import dataclass
from typing import Any, cast

from supabase import AsyncClient

MAX_ITEM_CHARS = 80
MAX_ITEMS = 8
MAX_TOTAL_CHARS = 700
_EMAIL = re.compile(r"\S+@\S+\.\S+")
_UUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")


@dataclass(frozen=True)
class LearnerSummary:
    text: str  # derived text-only personalisation summary; no name, email or id


def _clean(value: Any) -> str:
    if value is None or isinstance(value, dict | list):
        return ""  # only plain text and numbers are personalisation; nothing structured is serialised into a prompt
    text = _UUID.sub("", _EMAIL.sub("", str(value)))
    return " ".join(text.split())[:MAX_ITEM_CHARS]


def _items(value: Any) -> list[str]:
    seq = list(value.values()) if isinstance(value, dict) else value if isinstance(value, list) else []
    return [c for c in (_clean(v) for v in seq[:MAX_ITEMS]) if c]


def _pairs(value: Any) -> list[str]:
    if not isinstance(value, dict):
        return []
    pairs = (f"{_clean(k)}: {_clean(v)}" for k, v in list(value.items())[:MAX_ITEMS])
    return [p for p in pairs if not p.startswith(":") and not p.endswith(": ")]


def build_text(profile: dict[str, Any] | None, learning_topics: list[str], understood_count: int) -> str:
    parts: list[str] = []
    if profile:
        for label, values in (
            ("Goals", _items(profile.get("goals"))),
            ("Levels", _pairs(profile.get("subject_levels"))),
            ("Struggles with", _items(profile.get("struggle_topics"))),
            ("Preferences", _pairs(profile.get("style_prefs"))),
        ):
            if values:
                parts.append(f"{label}: {'; '.join(values)}")
    if learning_topics:
        parts.append(f"Currently learning: {'; '.join(_clean(t) for t in learning_topics)}")
    if understood_count:
        parts.append(f"Topics already understood: {understood_count}")
    return ". ".join(parts)[:MAX_TOTAL_CHARS] if parts else "No learner profile yet."


async def learner_summary(db: AsyncClient, user_id: str) -> LearnerSummary:
    profile_res = (
        await db.table("learning_profiles")
        .select("style_prefs,goals,subject_levels,struggle_topics")
        .eq("user_id", user_id)
        .execute()
    )
    topics_res = await db.table("subject_topics").select("name,status").eq("user_id", user_id).execute()
    profiles = cast(list[dict[str, Any]], profile_res.data)
    topics = cast(list[dict[str, Any]], topics_res.data)
    learning = [str(t["name"]) for t in topics if t["status"] == "learning"][:MAX_ITEMS]
    understood = sum(1 for t in topics if t["status"] == "understood")
    return LearnerSummary(text=build_text(profiles[0] if profiles else None, learning, understood))
