"""Step `match-topics`: classify one learning event to the user's topics and update topic status (PRD DSH-T1..T6).

Idempotent: the queue row is claimed once, evidence is unique per (topic, event), and the status comes from one SQL
function that reads the evidence rows only. Gemini only classifies; weights and status are deterministic."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID

from supabase import AsyncClient

from app import limits
from app.ai_schemas.topic_match import TopicMatchResult
from app.config import Settings
from app.errors import AppError, log
from app.gemini import Gemini
from app.jobs import step
from app.prompts.topic_match import TOPIC_MATCH_SYSTEM, TopicChoice, build_topic_match_prompt
from app.slots import gemini_slot

CONFIDENCE_MIN = 0.75  # PRD DSH-T3
# Evidence weights (PRD 6.7.6). Tunable constants; the status function in SQL applies the caps.
W_READING = 0.3
W_PRACTICE = 0.2
W_DEMO_FULL = 1.0
W_DEMO_TWO_QUESTIONS = 0.6
PASS_PERCENT = 70
MAX_BASIS_CHARS = 200


@dataclass(frozen=True)
class Tag:
    text: str
    correct: int | None = None
    total: int | None = None


@dataclass(frozen=True)
class Evidence:
    level: str
    weight: float
    assessment_pct: int | None


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def event_tags(event_type: str, payload: dict[str, Any]) -> list[Tag]:
    """The activity tags to match, read only from the keys of SD2. An item with a missing key is skipped."""
    topic = payload.get("topic")
    topic_text = topic.strip() if isinstance(topic, str) else ""
    if event_type == "quiz_submitted":
        per_topic = payload.get("per_topic")
        tags: list[Tag] = []
        if isinstance(per_topic, dict):
            for name, counts in per_topic.items():
                if isinstance(counts, list) and len(counts) == 2:
                    correct, total = _int(counts[0]), _int(counts[1])
                    if correct is not None and total and name.strip():
                        tags.append(Tag(name.strip(), correct, total))
        if not tags and topic_text:
            correct, total = _int(payload.get("correct")), _int(payload.get("total"))
            if correct is not None and total:
                tags.append(Tag(topic_text, correct, total))
        return tags
    if event_type == "coding_submitted":
        return [Tag(topic_text)] if topic_text else []
    if event_type == "reading_completed":
        title = payload.get("title")
        text = topic_text or (title.strip() if isinstance(title, str) else "")
        return [Tag(text)] if text else []
    return []  # coding_first_pass carries no evidence of its own: the passing coding_submitted event does


def event_title(event_type: str, payload: dict[str, Any], tags: list[Tag]) -> str:
    title = payload.get("title")
    if event_type == "reading_completed" and isinstance(title, str) and title.strip():
        return title.strip()[:200]
    label = "Quiz" if event_type == "quiz_submitted" else "Coding task"
    return f"{label}: {tags[0].text}"[:200] if tags else label


def evidence_for(event_type: str, payload: dict[str, Any], tags: list[Tag]) -> Evidence | None:
    """Level, weight and assessment percent for one topic from the tags matched to it (PRD 6.7.6)."""
    if event_type == "reading_completed":
        return Evidence("exposure", W_READING, None)
    if event_type == "quiz_submitted":
        total = sum(t.total or 0 for t in tags)
        if total <= 0:
            return None
        pct = round(100 * sum(t.correct or 0 for t in tags) / total)
        if pct >= PASS_PERCENT and total >= 3:
            return Evidence("demonstrated", W_DEMO_FULL, pct)
        if pct >= PASS_PERCENT and total == 2:
            return Evidence("demonstrated", W_DEMO_TWO_QUESTIONS, pct)
        return Evidence("practice", W_PRACTICE, pct)
    if event_type == "coding_submitted":
        passed = payload.get("passed")
        if not isinstance(passed, bool):
            return None
        passed_n, of_n = _int(payload.get("passed_tests")), _int(payload.get("total_tests"))
        pct = round(100 * passed_n / of_n) if passed_n is not None and of_n else (100 if passed else 0)
        return Evidence("demonstrated" if passed else "practice", W_DEMO_FULL if passed else W_PRACTICE, pct)
    return None


def _basis(model_basis: str, payload: dict[str, Any]) -> str:
    text = " ".join(model_basis.split())[:MAX_BASIS_CHARS]
    if payload.get("shortcut") is True:
        text = f"{text[: MAX_BASIS_CHARS - 32]} (hint 4 or solution used)".strip()
    return text


async def _classify(
    db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str, tags: list[Tag], topics: list[TopicChoice]
) -> TopicMatchResult:
    """One Gemini call, charged against the per-user backstop and the global counter, refunded on failure."""
    items = await limits.charge(db, cfg, limits.gemini_items(cfg, user_id, datetime.now(UTC)))
    try:
        async with gemini_slot(db, user_id):
            return await ai.generate_json(
                TopicMatchResult,
                system=TOPIC_MATCH_SYSTEM,
                prompt=build_topic_match_prompt([t.text for t in tags], topics),
                max_output_tokens=1024,
            )
    except BaseException:
        await limits.refund(db, items)
        raise


def accepted_matches(result: TopicMatchResult, tag_count: int, topic_count: int) -> dict[int, tuple[int, float, str]]:
    """tag index -> (topic index, confidence, basis): at least 0.75, in range, the best match per tag (DSH-T3)."""
    best: dict[int, tuple[int, float, str]] = {}
    for m in result.matches:
        if m.topic < 0 or m.topic >= topic_count or m.tag >= tag_count or m.confidence < CONFIDENCE_MIN:
            continue
        if m.tag not in best or m.confidence > best[m.tag][1]:
            best[m.tag] = (m.topic, m.confidence, m.basis)
    return best


async def _rows(db: AsyncClient, table: str, columns: str, user_id: str) -> list[dict[str, Any]]:
    res = await db.table(table).select(columns).eq("user_id", user_id).execute()
    return cast(list[dict[str, Any]], res.data)


async def _match(db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str, event_id: str) -> int:
    res = (
        await db.table("learning_events")
        .select("type,payload,occurred_at")
        .eq("id", event_id)
        .eq("user_id", user_id)
        .execute()
    )
    events = cast(list[dict[str, Any]], res.data)
    if not events:
        return 0
    event_type, payload = str(events[0]["type"]), cast(dict[str, Any], events[0]["payload"] or {})
    tags = event_tags(event_type, payload)
    topic_rows = await _rows(db, "subject_topics", "id,subject_id,name", user_id)
    if not tags or not topic_rows:
        return 0  # nothing to match: no Gemini call
    subjects = {r["id"]: str(r["name"]) for r in await _rows(db, "subjects", "id,name", user_id)}
    choices = [TopicChoice(subjects.get(r["subject_id"], ""), str(r["name"])) for r in topic_rows]

    matches = accepted_matches(await _classify(db, cfg, ai, user_id, tags, choices), len(tags), len(choices))
    by_topic: dict[int, list[tuple[Tag, float, str]]] = {}
    for tag_index, (topic_index, confidence, model_basis) in matches.items():
        by_topic.setdefault(topic_index, []).append((tags[tag_index], confidence, model_basis))

    rows: list[dict[str, Any]] = []
    for topic_index, found in by_topic.items():
        matched = [tag for tag, _, _ in found]
        evidence = evidence_for(event_type, payload, matched)
        if evidence is None:
            continue
        _, confidence, model_basis = max(found, key=lambda f: f[1])
        rows.append(
            {
                "topic_id": topic_rows[topic_index]["id"],
                "user_id": user_id,
                "event_id": event_id,
                "weight": evidence.weight,
                "confidence": round(confidence, 3),
                "basis": _basis(model_basis, payload),
                "level": evidence.level,
                "assessment_pct": evidence.assessment_pct,
                "title": event_title(event_type, payload, matched),
                "occurred_at": events[0]["occurred_at"],
            }
        )
    if rows:  # unique (topic_id, event_id): a retry never counts an event twice (DSH-T6)
        await db.table("topic_evidence").upsert(rows, on_conflict="topic_id,event_id", ignore_duplicates=True).execute()
        for row in rows:
            await db.rpc("recompute_topic_status", {"p_user": user_id, "p_topic": row["topic_id"]}).execute()
    return len(rows)


async def _refresh_radar(db: AsyncClient, user_id: str) -> None:
    try:
        from app.services.analysis import recompute_radar  # type: ignore[import-not-found,unused-ignore]
    except ImportError:
        return
    try:
        await recompute_radar(db, user_id)
    except Exception:  # boundary: the evidence is stored; the radar is rebuilt by the next event
        log.warning("radar recompute failed after topic matching")


def _ids(payload: dict[str, Any]) -> tuple[str, str]:
    try:
        return str(UUID(str(payload["user_id"]))), str(UUID(str(payload["event_id"])))
    except (KeyError, ValueError):
        raise AppError(422, "validation_error", "The step input is not valid.") from None


@step("match-topics")
async def match_topics(db: AsyncClient, cfg: Settings, ai: Gemini, payload: dict[str, Any]) -> dict[str, Any]:
    user_id, event_id = _ids(payload)
    claim = cast(
        dict[str, Any], (await db.rpc("claim_topic_match", {"p_user": user_id, "p_event": event_id}).execute()).data
    )
    if not claim["claimed"]:
        return {"status": claim["status"], "matched": 0}
    try:
        matched = await _match(db, cfg, ai, user_id, event_id)
    except BaseException as exc:
        code = exc.code if isinstance(exc, AppError) else "internal_error"
        status = await db.rpc(
            "finish_topic_match", {"p_user": user_id, "p_event": event_id, "p_ok": False, "p_error": code}
        ).execute()
        if status.data == "dead":  # dead-lettered after 3 attempts: operators are alerted through the error log
            log.error("topic match dead-lettered", extra={"event_id": event_id, "error_code": code})
        raise
    await db.rpc(
        "finish_topic_match", {"p_user": user_id, "p_event": event_id, "p_ok": True, "p_error": None}
    ).execute()
    await _refresh_radar(db, user_id)
    return {"status": "done", "matched": matched}
