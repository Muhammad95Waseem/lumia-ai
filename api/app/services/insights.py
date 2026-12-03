"""Tutor Insights (PRD ANL-T1..T5).

Rules enforced here, in code and not in the prompt:
* ANL-T3: the prompt is built from aggregated metrics only (``build_prompt_input``); chat messages are never read.
* ANL-T4: one insight per user per local date (``save_tutor_insight``); the same step run twice does not duplicate.
* ANL-T2 / failure: nothing is written until the model output has been validated, so a failed run keeps the
  previous insight. New evidence = 3 or more events since the last insight, or a radar axis moved by 10 points.
* No claim without evidence: topics named in an action must come from the user's own results; the words
  "master*" and "fail*" are refused.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any, Final, Literal, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app import limits
from app.ai_schemas.insights import InsightOut
from app.errors import AppError
from app.jobs import run_step
from app.prompts.insights import (
    INSIGHT_SYSTEM,
    CodingDigest,
    CourseDigest,
    InsightPromptInput,
    QuizDigest,
    TopicStat,
    build_insight_prompt,
)
from app.schemas.insights import RefreshInsightResponse, TutorInsight
from app.services import analysis
from app.slots import gemini_slot

if TYPE_CHECKING:
    from supabase import AsyncClient

    from app.config import Settings
    from app.gemini import Gemini

MIN_TOTAL_EVENTS: Final = 3  # below this there is nothing to say (insufficient_evidence)
MIN_NEW_EVENTS: Final = 3  # ANL-T2: new evidence since the last insight
REUSE_HOURS: Final = 6  # UL-3: a refresh inside this window returns the stored insight
TOPIC_MIN_ITEMS: Final = 3  # a topic needs this many results before it is called weak or strong
WEAK_BELOW: Final = 0.5
STRONG_AT: Final = 0.8
MAX_DIGEST: Final = 8
INSIGHT_ACTIONS: Final = ("practice_topic", "continue_course", "review_concept", "take_quiz")
_BANNED_CLAIM = re.compile(r"\b(master(?:y|ed|ing)?|fail(?:s|ed|ing|ure|ures)?)\b", re.IGNORECASE)
_UNSAFE_TEXT = re.compile(r"[<>`]|https?://|www\.", re.IGNORECASE)

Reason = Literal["generate", "no_new_evidence", "insufficient_evidence"]


@dataclass(frozen=True)
class CourseRef:
    course_id: str
    title: str
    percent: int
    current_title: str | None


@dataclass(frozen=True)
class Metrics:
    last_id: str | None
    last_text: str | None
    last_local_date: date | None
    last_created_at: datetime | None
    today_exists: bool
    total_events: int
    events_since_last: int
    radar: dict[str, float | None]
    radar_counts: dict[str, dict[str, Any]]
    radar_at_last: dict[str, float | None] | None
    radar_30d: dict[str, float | None] | None
    quizzes: list[analysis.QuizAttempt]
    codings: list[analysis.CodingAttempt]
    courses: list[CourseRef]


@dataclass(frozen=True)
class Allowed:
    """What an action may point at: only the user's own topics and in-progress courses."""

    topics: dict[str, str]
    courses: list[CourseRef]


# ---- reading the metrics -----------------------------------------------------------------------
def _dt(v: object) -> datetime | None:
    if not isinstance(v, str):
        return None
    try:
        at = datetime.fromisoformat(v)
    except ValueError:
        return None
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def _scores(v: object) -> dict[str, float | None] | None:
    if not isinstance(v, dict):
        return None
    inner = v.get("scores")
    if not isinstance(inner, dict):
        return None
    return {k: analysis.as_number(inner.get(k)) for k in analysis.DIMENSIONS}


def parse_metrics(raw: dict[str, Any]) -> Metrics:
    last = raw.get("last_insight") if isinstance(raw.get("last_insight"), dict) else None
    latest = raw.get("radar_latest") if isinstance(raw.get("radar_latest"), dict) else None
    counts = latest.get("evidence_counts") if latest else None
    quizzes = [q for q in (analysis.parse_quiz(e) for e in raw.get("recent_quizzes") or [] if isinstance(e, dict)) if q]
    codings = [
        c for c in (analysis.parse_coding(e) for e in raw.get("recent_codings") or [] if isinstance(e, dict)) if c
    ]
    courses = [
        CourseRef(
            str(c["course_id"]),
            str(c.get("title") or ""),
            int(c.get("percent") or 0),
            c.get("current_title") if isinstance(c.get("current_title"), str) else None,
        )
        for c in raw.get("courses") or []
        if isinstance(c, dict) and c.get("course_id")
    ]
    last_date = None
    if last and isinstance(last.get("local_date"), str):
        try:
            last_date = date.fromisoformat(last["local_date"][:10])
        except ValueError:
            last_date = None
    return Metrics(
        last_id=str(last["id"]) if last and last.get("id") else None,
        last_text=last["text"] if last and isinstance(last.get("text"), str) else None,
        last_local_date=last_date,
        last_created_at=_dt(last.get("created_at")) if last else None,
        today_exists=raw.get("today_exists") is True,
        total_events=int(raw.get("total_events") or 0),
        events_since_last=int(raw.get("events_since_last") or 0),
        radar=_scores(latest) or {k: None for k in analysis.DIMENSIONS},
        radar_counts=cast(dict[str, dict[str, Any]], counts) if isinstance(counts, dict) else {},
        radar_at_last=_scores(raw.get("radar_at_last_insight")),
        radar_30d=_scores(raw.get("radar_30d_ago")),
        quizzes=quizzes,
        codings=codings,
        courses=courses,
    )


async def load_metrics(db: AsyncClient, user_id: str, local_date: date) -> Metrics:
    res = await db.rpc("insight_metrics", {"p_user": user_id, "p_local_date": local_date.isoformat()}).execute()
    return parse_metrics(cast(dict[str, Any], res.data or {}))


# ---- the evidence decision (one place, used by the route and by the step) ---------------------------
def decide(m: Metrics, now: datetime) -> Reason:
    if m.total_events < MIN_TOTAL_EVENTS or not (m.quizzes or m.codings):
        return "insufficient_evidence"
    if m.last_id is None:
        return "generate"
    if m.last_created_at is not None and now - m.last_created_at < timedelta(hours=REUSE_HOURS):
        return "no_new_evidence"
    if m.events_since_last >= MIN_NEW_EVENTS:
        return "generate"
    if m.radar_at_last is not None and analysis.significant_change({"scores": m.radar_at_last}, m.radar):
        return "generate"
    return "no_new_evidence"


# ---- building the prompt (aggregates only) ----------------------------------------------------------
def _days_ago(at: datetime, now: datetime) -> int:
    return max(0, (now - at).days)


def _topic_stats(m: Metrics) -> dict[str, list[int]]:
    stats: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for q in m.quizzes:
        for topic, (correct, total) in q.per_topic.items():
            key = analysis.normalize_concept(topic)
            if key:
                stats[key][0] += correct
                stats[key][1] += total
    for c in m.codings:
        if c.topic:
            stats[c.topic][0] += 1 if c.passed else 0
            stats[c.topic][1] += 1
    return stats


def build_prompt_input(m: Metrics, now: datetime) -> tuple[InsightPromptInput, Allowed]:
    stats = _topic_stats(m)
    rated = [(t, c, n) for t, (c, n) in stats.items() if n >= TOPIC_MIN_ITEMS]
    weak = sorted((x for x in rated if x[1] / x[2] < WEAK_BELOW), key=lambda x: (x[1] / x[2], -x[2]))[:3]
    strong = sorted((x for x in rated if x[1] / x[2] >= STRONG_AT), key=lambda x: (-x[1] / x[2], -x[2]))[:3]

    base = m.radar_at_last or m.radar_30d or {}
    change = {k: round(v - b, 1) for k, v in m.radar.items() if v is not None and (b := base.get(k)) is not None}
    missing = {
        k: f"{m.radar_counts.get(k, {}).get('have', 0)}/{m.radar_counts.get(k, {}).get('need', analysis.MIN_EVIDENCE[k])}"
        for k, v in m.radar.items()
        if v is None
    }
    courses = [CourseDigest(i + 1, c.title, c.percent, c.current_title) for i, c in enumerate(m.courses[:5])]
    prompt = InsightPromptInput(
        radar=dict(m.radar),
        radar_change=change,
        missing_evidence=missing,
        new_events=m.events_since_last,
        quizzes=[
            QuizDigest(round(q.percent), _main_topic(q), q.difficulty, _days_ago(q.at, now))
            for q in m.quizzes[:MAX_DIGEST]
        ],
        codings=[
            CodingDigest(
                c.passed, c.passed_tests, c.total_tests, c.language, c.topic, c.attempt_number, _days_ago(c.at, now)
            )
            for c in m.codings[:MAX_DIGEST]
        ],
        needs_practice=[TopicStat(t, c, n) for t, c, n in weak],
        going_well=[TopicStat(t, c, n) for t, c, n in strong],
        courses=courses,
        previous_text=m.last_text,
    )
    topics = {t: t for t in stats}
    return prompt, Allowed(topics, m.courses[:5])


def _main_topic(q: analysis.QuizAttempt) -> str | None:
    if not q.per_topic:
        return None
    return analysis.normalize_concept(max(q.per_topic.items(), key=lambda kv: kv[1][1])[0])


# ---- validating the model output ----------------------------------------------------------------
def validate_output(
    out: InsightOut, allowed: Allowed, m: Metrics, local_date: date
) -> tuple[str, str | None, dict[str, Any]]:
    """Returns (text, action, evidence_ref). Raises ai_invalid_output; nothing has been written yet."""
    notes = [o.strip() for o in out.observations]
    if not notes or any(not n or len(n) > 280 or _UNSAFE_TEXT.search(n) or _BANNED_CLAIM.search(n) for n in notes):
        raise AppError(502, "ai_invalid_output", "The insight could not be produced. Please try again.")

    action: str | None = None
    topic: str | None = None
    course_id: str | None = None
    if out.action in ("practice_topic", "take_quiz", "review_concept"):
        key = analysis.normalize_concept(out.topic)
        if key and key in allowed.topics:
            action, topic = out.action, allowed.topics[key]
    elif out.action == "continue_course" and 1 <= out.course_ref <= len(allowed.courses):
        action, course_id = "continue_course", allowed.courses[out.course_ref - 1].course_id

    evidence_ref = {
        "topic": topic,
        "course_id": course_id,
        "activity_id": None,
        "dimension": None if out.dimension == "none" else out.dimension,
        "events": m.events_since_last if m.last_id else m.total_events,
        "since": (m.last_local_date or local_date).isoformat(),
    }
    return "\n\n".join(notes), action, evidence_ref


# ---- the step body, the refresh route and feedback -----------------------------------------------
async def generate_for_user(
    db: AsyncClient, ai: Gemini, user_id: str, local_date: date, now: datetime | None = None
) -> dict[str, Any]:
    """Body of the ``insights-generate`` step. Charges nothing. Returns {generated, insight_id}."""
    now = now or datetime.now(UTC)
    m = await load_metrics(db, user_id, local_date)
    if decide(m, now) != "generate":
        return {"generated": False, "insight_id": m.last_id}

    prompt_input, allowed = build_prompt_input(m, now)
    async with gemini_slot(db, user_id):
        out = await ai.generate_json(
            InsightOut, system=INSIGHT_SYSTEM, prompt=build_insight_prompt(prompt_input), max_output_tokens=800
        )
    text, action, evidence_ref = validate_output(out, allowed, m, local_date)

    saved = await db.rpc(
        "save_tutor_insight",
        {
            "p_user": user_id,
            "p_local_date": local_date.isoformat(),
            "p_text": text,
            "p_action": action,
            "p_evidence_ref": evidence_ref,
            "p_replace": m.today_exists,
        },
    ).execute()
    row = cast(dict[str, Any], saved.data or {})
    return {"generated": True, "insight_id": row.get("id")}


async def _local_date(db: AsyncClient, user_id: str, now: datetime) -> date:
    res = await db.table("profiles").select("timezone").eq("user_id", user_id).limit(1).execute()
    rows = cast(list[dict[str, Any]], res.data or [])
    try:
        zone = ZoneInfo(str(rows[0]["timezone"])) if rows else UTC
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        zone = UTC
    return now.astimezone(zone).date()


async def fetch_insight(db: AsyncClient, user_id: str, insight_id: str | None) -> TutorInsight | None:
    if not insight_id:
        return None
    res = await (
        db.table("tutor_insights")
        .select("id,local_date,text,action,evidence_ref,feedback,created_at")
        .eq("user_id", user_id)
        .eq("id", insight_id)
        .limit(1)
        .execute()
    )
    rows = cast(list[dict[str, Any]], res.data or [])
    return TutorInsight.model_validate(rows[0]) if rows else None


async def refresh(db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str) -> RefreshInsightResponse:
    """POST /v1/insights/refresh. Evidence is checked first, so a request that needs no model call costs nothing."""
    now = datetime.now(UTC)
    local_date = await _local_date(db, user_id, now)
    m = await load_metrics(db, user_id, local_date)
    reason = decide(m, now)
    if reason != "generate":
        return RefreshInsightResponse(insight=await fetch_insight(db, user_id, m.last_id), reason=reason)

    items = [*limits.build_items(cfg, user_id, "insights", now), *limits.gemini_items(cfg, user_id, now)]
    await limits.charge(db, cfg, items, now)
    try:
        result = await run_step(
            db, cfg, ai, "insights-generate", {"user_id": user_id, "local_date": local_date.isoformat()}
        )
    except Exception:
        await limits.refund(db, items)  # a failed run keeps the previous insight and is not charged (AI-7)
        raise
    insight_id = result.get("insight_id")
    if not result.get("generated"):
        await limits.refund(db, items)
        return RefreshInsightResponse(
            insight=await fetch_insight(db, user_id, str(insight_id) if insight_id else m.last_id),
            reason="no_new_evidence",
        )
    return RefreshInsightResponse(insight=await fetch_insight(db, user_id, str(insight_id)), reason="generated")


async def set_feedback(db: AsyncClient, user_id: str, insight_id: str, feedback: str) -> None:
    res = (
        await db.table("tutor_insights")
        .update({"feedback": feedback})
        .eq("id", insight_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not res.data:
        raise AppError(404, "not_found", "That insight was not found.")
