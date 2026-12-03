"""Chat (PRD 6.3, CHAT-1..32): sessions, context assembly, the streaming message flow and resource generation.

Two endpoints generate resources and they share ``run_modes``:
* ``send_message`` with modes on: extracts the topic, streams a short lead-in, runs the modes, and returns the cards
  in ``done.resources`` (SD3). A missing topic gives one clarifying question (``done.usage.clarify``).
* ``generate``: the offer button and per-mode Retry; returns ``GenerateResponse``.
A card is claimed per (chat, request id, kind) before work starts, so a double click or a replay creates one resource
(CHAT-16); each mode is charged and refunded on its own, so a failed mode costs nothing and never hides the other.

Persistence rule (TD 4.11): everything is saved before the generator ends. A disconnect stores the partial text as
``stopped`` (refunded when there is none); a modes request that already started is finished in the background (CHAT-7).
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Final, TypeVar, cast

from app import limits
from app.ai_schemas.chat import ChatParamsOut, SummaryOut, TitleOut
from app.errors import AppError
from app.prompts.chat import (
    CHAT_SYSTEM,
    EXTRACT_SYSTEM,
    OFFER_HINT,
    SUMMARY_SYSTEM,
    TITLE_SYSTEM,
    build_extract_prompt,
    build_summary_prompt,
    build_title_prompt,
    fence,
)
from app.schemas.chat import ChatSession, GenerateRequest, GenerateResponse, SendMessageRequest
from app.schemas.common import DoneEvent, ErrorEvent, ResourceCard, ResourceRef, StatusEvent, TokenEvent
from app.services import profile
from app.slots import gemini_slot
from app.sse import sse

if TYPE_CHECKING:
    from supabase import AsyncClient

    from app.config import Settings
    from app.gemini import Gemini

log = logging.getLogger("lumia")
T = TypeVar("T")

DEFAULT_TITLE: Final = "New chat"
MODE_KIND: Final = {"code": "task", "quiz": "quiz", "course": "course"}
MODE_ALLOWANCE: Final = {"code": "task_gen", "quiz": "quiz_gen", "course": "course_gen"}
MODE_GEMINI_ITEMS: Final = {"code": 2, "quiz": 2, "course": 16}  # AI requests per generation (PRD UL-3)
MODE_LABEL: Final = {"code": "coding task", "quiz": "quiz", "course": "course"}
CONTEXT_TOKEN_BUDGET: Final = 2000  # TD 7.5
CHARS_PER_TOKEN: Final = 4
CONTEXT_FETCH: Final = 60
SUMMARY_EVERY: Final = 10  # CHAT-25
SUMMARY_KEEP_RECENT: Final = 4
MAX_REPLY_TOKENS: Final = 1024
QUIZ_DEFAULT: Final = 10
QUIZ_MIN, QUIZ_MAX = 3, 20  # PRD CHAT-14

_background: set[asyncio.Task[Any]] = set()


# ---- small helpers ----------------------------------------------------------------------------------
def _spawn(coro: Awaitable[T]) -> asyncio.Task[T]:
    task = asyncio.ensure_future(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)
    return task


async def _shield(coro: Awaitable[T]) -> T:
    """Run persistence so that a cancelled caller (client gone) cannot interrupt it half way."""
    return await asyncio.shield(_spawn(coro))


def _rows(res: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], res.data or [])


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // CHARS_PER_TOKEN) if text else 0


def _ev(event: str, model: Any) -> str:
    return sse(event, model.model_dump(mode="json"))


# ---- sessions ---------------------------------------------------------------------------------------
@dataclass(frozen=True)
class SessionRow:
    id: str
    title: str
    summary: str
    summary_through_seq: int
    last_seq: int
    created_at: str
    updated_at: str

    def wire(self) -> ChatSession:
        return ChatSession.model_validate(
            {"id": self.id, "title": self.title, "created_at": self.created_at, "updated_at": self.updated_at}
        )


_SESSION_COLS = "id,title,summary,summary_through_seq,last_seq,created_at,updated_at"


def _session(row: dict[str, Any]) -> SessionRow:
    return SessionRow(
        str(row["id"]),
        str(row["title"]),
        str(row.get("summary") or ""),
        int(row.get("summary_through_seq") or 0),
        int(row.get("last_seq") or 0),
        str(row["created_at"]),
        str(row["updated_at"]),
    )


async def owned_session(db: AsyncClient, user_id: str, session_id: str) -> SessionRow:
    """404 for a missing or foreign session, never 403 (TD 4.2 step 3)."""
    res = (
        await db.table("chat_sessions")
        .select(_SESSION_COLS)
        .eq("id", session_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    rows = _rows(res)
    if not rows:
        raise AppError(404, "not_found", "That conversation was not found.")
    return _session(rows[0])


async def create_session(db: AsyncClient, user_id: str) -> ChatSession:
    res = await db.table("chat_sessions").insert({"user_id": user_id}).execute()
    return _session(_rows(res)[0]).wire()


async def rename_session(db: AsyncClient, user_id: str, session_id: str, title: str) -> ChatSession:
    res = (
        await db.table("chat_sessions")
        .update({"title": title.strip()})
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    rows = _rows(res)
    if not rows:
        raise AppError(404, "not_found", "That conversation was not found.")
    return _session(rows[0]).wire()


async def delete_session(db: AsyncClient, user_id: str, session_id: str) -> None:
    res = await db.rpc("delete_chat_session", {"p_user": user_id, "p_session": session_id}).execute()
    if res.data is not True:
        raise AppError(404, "not_found", "That conversation was not found.")


def title_from_prompt(text: str) -> str:
    """The immediate title (CHAT-19): the first prompt, at most 60 characters, cut at a word."""
    one = " ".join(text.split())
    if not one:
        return DEFAULT_TITLE
    if len(one) <= 60:
        return one
    cut = one[:59].rsplit(" ", 1)[0] or one[:59]
    return cut.rstrip(",.;:!?-") + "\u2026"


# ---- modes ------------------------------------------------------------------------------------------
def check_modes(modes: Sequence[str]) -> None:
    if len(set(modes)) != len(modes):
        raise AppError(422, "validation_error", "Modes must not repeat.", field="modes")
    if "course" in modes and len(modes) > 1:
        raise AppError(422, "validation_error", "Course mode cannot be combined with Code or Quiz.", field="modes")


_BUILD_VERB = r"(?:make|create|generate|build|give|write|prepare|set\s+up|design)"
_NOUNS = {
    "quiz": r"(?:quiz(?:zes)?|multiple[- ]choice|mcqs?|practice\s+questions)",
    "code": r"(?:coding|programming|code)\s+(?:task|challenge|exercise|problem|practice)s?|practice\s+(?:task|problem)s?|exercises?",
    "course": r"(?:course|curriculum|learning\s+path|study\s+plan|roadmap)",
}
_TOPIC_RE = re.compile(r"\b(?:on|about|covering|for|in|of)\s+(.{2,300}?)[\s.!?]*$", re.IGNORECASE | re.DOTALL)


def detect_offer(content: str) -> dict[str, Any] | None:
    """Plain-text request for a quiz, task or course while no mode is on (CHAT-9): English keywords only.
    Returns {"modes": [...], "topic": "..."} for the offer button, else None."""
    text = " ".join(content.split())
    found: list[str] = []
    for mode, noun in _NOUNS.items():
        asks = re.search(rf"\b{_BUILD_VERB}\b(?:\W+\w+){{0,6}}?\W+(?:{noun})\b", text, re.IGNORECASE)
        asks_me = mode == "quiz" and re.search(r"\b(?:quiz|test)\s+me\b", text, re.IGNORECASE)
        if asks or asks_me:
            found.append(mode)
    if not found:
        return None
    modes = ["course"] if "course" in found else found
    m = _TOPIC_RE.search(text)
    topic = (m.group(1) if m else text)[:300].strip()
    return {"modes": modes, "topic": topic}


def clarify_text(modes: Sequence[str]) -> str:
    if modes == ["course"]:
        return (
            "Course mode is on. What would you like to learn, and at what level (beginner, intermediate or advanced)?"
        )
    if modes == ["code"]:
        return "Code mode is on. What should the coding task be about?"
    if modes == ["quiz"]:
        return "Quiz mode is on. What topic should the quiz cover?"
    return "Code and Quiz modes are on. What topic should they cover?"


def _labels(modes: Sequence[str]) -> str:
    """Always in the same order (code, quiz, course), however the calls finished."""
    return " and ".join(MODE_LABEL[m] for m in sorted(modes, key=list(MODE_LABEL).index))


def lead_in(modes: Sequence[str], topic: str) -> str:
    return f"I'll put together a {_labels(modes)} on {' '.join(topic.split())[:120]}."


def outcome_text(created: list[str], failed: list[str]) -> str:
    parts: list[str] = []
    if created:
        one = len(created) == 1
        parts.append(
            f"Your {_labels(created)} {'is' if one else 'are'} ready. Open {'it' if one else 'them'} from the "
            f"{'card' if one else 'cards'} below."
        )
    if failed:
        parts.append(
            f"The {_labels(failed)} could not be created this time. Use Retry on it; nothing was charged for it."
        )
    return " ".join(parts) or "Nothing was created."


@dataclass(frozen=True)
class GenerationRequest:
    topic: str
    count: int
    difficulty: str | None
    language: str | None
    level: str | None
    goals: str | None
    context: str  # the derived rolling summary only (CHAT-32): never earlier raw messages


def _count(n: int | None) -> int:
    return QUIZ_DEFAULT if not n else max(QUIZ_MIN, min(QUIZ_MAX, n))


def request_from_params(params: ChatParamsOut, summary: str) -> GenerationRequest:
    level = params.level.strip() or None
    context = summary[:1500] + (f"\nStated level: {level}" if level else "")
    return GenerationRequest(
        topic=params.topic.strip()[:300],
        count=_count(params.question_count),
        difficulty=None if params.difficulty == "none" else params.difficulty,
        language=None if params.language == "none" else params.language,
        level=level,
        goals=params.goals.strip() or None,
        context=context.strip(),
    )


@dataclass
class ModeOutcome:
    mode: str
    claim_id: str | None = None
    ref: ResourceRef | None = None
    stored: ResourceCard | None = None
    error: AppError | None = None


def _href(kind: str, ref_id: str | None) -> str:
    return {"quiz": "/quiz", "task": "/sandbox"}.get(kind) or f"/courses/{ref_id}"


def _card(claim_id: str, ref: ResourceRef, message_id: str | None) -> ResourceCard:
    summary = {**ref.summary, **({"message_id": message_id} if message_id else {})}
    return ResourceCard(
        id=claim_id,
        kind=ref.kind,
        ref_id=ref.ref_id,
        title=ref.title,
        summary=summary,
        state="available",
        href=_href(ref.kind, ref.ref_id),
    )


def _stored_card(row: dict[str, Any]) -> ResourceCard:
    return ResourceCard(
        id=str(row["id"]),
        kind=row["kind"],
        ref_id=row.get("ref_id"),
        title=str(row.get("title") or ""),
        summary=cast(dict[str, Any], row.get("summary") or {}),
        state=row.get("resource_state") or row.get("state") or "available",
        href=_href(row["kind"], row.get("ref_id")),
    )


async def _generate_one(
    db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str, session_id: str, mode: str, req: GenerationRequest
) -> ResourceRef:
    # Imported lazily and only for the mode that needs them: another agent's module may be missing (Contract 5.5).
    if mode == "quiz":
        from app.services import practice

        return await practice.generate_quiz(
            db,
            cfg,
            ai,
            user_id,
            topic=req.topic,
            context=req.context,
            count=req.count,
            difficulty=req.difficulty,
            source_session_id=session_id,
        )
    if mode == "code":
        from app.services import practice

        return await practice.generate_task(
            db,
            cfg,
            ai,
            user_id,
            topic=req.topic,
            context=req.context,
            language=req.language,
            difficulty=req.difficulty,
            source_session_id=session_id,
        )
    from app.services import courses

    started = await courses.start_course(
        db, cfg, user_id, topic=req.topic, level=req.level, goals=req.goals, source_session_id=session_id
    )
    if not started.course_id:
        raise AppError(500, "internal_error", "The course could not be started.")
    return ResourceRef(
        ref_id=started.course_id, kind="course", title=req.topic[:200], summary={"topic": req.topic, "level": req.level}
    )


async def _release(db: AsyncClient, user_id: str, claim_id: str) -> None:
    await db.rpc("release_chat_resource", {"p_user": user_id, "p_resource": claim_id}).execute()


async def _one_mode(
    db: AsyncClient,
    cfg: Settings,
    ai: Gemini,
    user_id: str,
    session_id: str,
    cmid: str,
    mode: str,
    req: GenerationRequest,
) -> ModeOutcome:
    claim = cast(
        dict[str, Any],
        (
            await db.rpc(
                "claim_chat_resource",
                {"p_user": user_id, "p_session": session_id, "p_cmid": cmid, "p_kind": MODE_KIND[mode]},
            ).execute()
        ).data,
    )
    if claim["state"] == "done":
        return ModeOutcome(mode, stored=_stored_card(claim))
    if claim["state"] == "in_progress":
        return ModeOutcome(mode, error=AppError(409, "job_in_progress", "That request is already being processed."))
    claim_id = str(claim["id"])

    now = datetime.now(UTC)
    items = [
        *limits.build_items(cfg, user_id, MODE_ALLOWANCE[mode], now),
        *limits.gemini_items(cfg, user_id, now, MODE_GEMINI_ITEMS[mode]),
    ]
    try:
        await limits.charge(db, cfg, items, now)
    except AppError as exc:
        await _release(db, user_id, claim_id)
        return ModeOutcome(mode, error=exc)
    try:
        ref = await _generate_one(db, cfg, ai, user_id, session_id, mode, req)
    except AppError as exc:
        await limits.refund(db, items)
        await _release(db, user_id, claim_id)
        return ModeOutcome(mode, error=exc)
    except asyncio.CancelledError:
        await _shield(_undo(db, user_id, claim_id, items))
        raise
    except Exception:
        log.exception("resource generation failed", extra={"mode": mode})
        await limits.refund(db, items)
        await _release(db, user_id, claim_id)
        return ModeOutcome(mode, error=AppError(500, "internal_error", "Something went wrong while creating it."))
    return ModeOutcome(mode, claim_id=claim_id, ref=ref)


async def _undo(db: AsyncClient, user_id: str, claim_id: str, items: list[Any]) -> None:
    await limits.refund(db, items)
    await _release(db, user_id, claim_id)


async def run_modes(
    db: AsyncClient,
    cfg: Settings,
    ai: Gemini,
    user_id: str,
    session_id: str,
    cmid: str,
    modes: Sequence[str],
    req: GenerationRequest,
) -> list[ModeOutcome]:
    """Code and Quiz run in parallel; one failing never hides the other (CHAT-16)."""
    return list(await asyncio.gather(*(_one_mode(db, cfg, ai, user_id, session_id, cmid, m, req) for m in modes)))


def _errors(outcomes: list[ModeOutcome]) -> list[dict[str, Any]]:
    return [{"mode": o.mode, "code": o.error.code, "message": o.error.message} for o in outcomes if o.error]


def _resources_payload(outcomes: list[ModeOutcome]) -> list[dict[str, Any]]:
    return [
        {"id": o.claim_id, "ref_id": o.ref.ref_id, "title": o.ref.title, "summary": o.ref.summary}
        for o in outcomes
        if o.ref and o.claim_id
    ]


def _cards(outcomes: list[ModeOutcome], message_id: str | None) -> list[ResourceCard]:
    out: list[ResourceCard] = []
    for o in outcomes:
        if o.stored:
            out.append(o.stored)
        elif o.ref and o.claim_id:
            out.append(_card(o.claim_id, o.ref, message_id))
    return out


# ---- context (TD 7.5) ---------------------------------------------------------------------------------
@dataclass(frozen=True)
class Turn:
    role: str
    content: str


async def load_turns(db: AsyncClient, user_id: str, session: SessionRow, before_seq: int) -> tuple[list[Turn], bool]:
    """Messages after the rolling summary, newest last, cut at 2,000 tokens. The bool says the window overflowed."""
    res = await (
        db.table("chat_messages")
        .select("seq,role,content")
        .eq("session_id", session.id)
        .eq("user_id", user_id)
        .gt("seq", session.summary_through_seq)
        .lt("seq", before_seq)
        .order("seq", desc=True)
        .limit(CONTEXT_FETCH)
        .execute()
    )
    rows = _rows(res)
    budget = CONTEXT_TOKEN_BUDGET * CHARS_PER_TOKEN
    kept: list[Turn] = []
    used = 0
    overflow = len(rows) >= CONTEXT_FETCH
    for r in rows:
        text = str(r["content"])
        if used + len(text) > budget and kept:
            overflow = True
            break
        kept.append(Turn(str(r["role"]), text))
        used += len(text)
    kept.reverse()
    return kept, overflow


def _content(role: str, text: str) -> Any:
    from google.genai import types

    return types.Content(role=role, parts=[types.Part(text=text)])


def build_contents(learner: str, summary: str, turns: list[Turn], current: str) -> list[Any]:
    """System and mode instructions go in system_instruction; then: personalisation, rolling summary, recent turns, now."""
    head: list[str] = []
    if learner.strip():
        head.append(fence("learner_summary", learner.strip()))
    if summary.strip():
        head.append(fence("conversation_summary", summary.strip()))
    items: list[tuple[str, str]] = [("user", "\n".join(head))] if head else []
    for t in turns:
        items.append(("user", fence("user_message", t.content)) if t.role == "user" else ("model", t.content))
    items.append(("user", fence("user_message", current)))
    merged: list[tuple[str, str]] = []
    for role, text in items:  # Gemini expects alternating roles
        if merged and merged[-1][0] == role:
            merged[-1] = (role, merged[-1][1] + "\n\n" + text)
        else:
            merged.append((role, text))
    return [_content(role, text) for role, text in merged]


# ---- the streaming message ----------------------------------------------------------------------------
@dataclass
class _Turn:
    user_id: str
    session: SessionRow
    cmid: str
    user_message_id: str
    user_seq: int
    content: str
    modes: Sequence[str]
    items: list[Any]
    refine_title_from: str | None
    offer: dict[str, Any] | None = None
    parts: list[str] = field(default_factory=list)
    outcomes: list[ModeOutcome] = field(default_factory=list)
    usage: dict[str, Any] = field(default_factory=dict)
    overflow: bool = False
    mode_task: asyncio.Task[list[ModeOutcome]] | None = None

    def text(self) -> str:
        return "".join(self.parts).strip()


async def _stored_answer(db: AsyncClient, user_id: str, session_id: str, user_message_id: str) -> dict[str, Any] | None:
    gens = _rows(
        await db.table("chat_generations")
        .select("assistant_message_id,status")
        .eq("user_message_id", user_message_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not gens or not gens[0].get("assistant_message_id"):
        return None
    msgs = _rows(
        await db.table("chat_messages")
        .select("id,content")
        .eq("id", gens[0]["assistant_message_id"])
        .eq("user_id", user_id)
        .eq("session_id", session_id)
        .limit(1)
        .execute()
    )
    return msgs[0] if msgs else None


async def _replay_events(db: AsyncClient, user_id: str, session_id: str, answer: dict[str, Any]) -> AsyncIterator[str]:
    """A replayed client_message_id returns the stored answer and charges nothing (CHAT-4)."""
    yield _ev("token", TokenEvent(text=str(answer["content"])))
    rows = _rows(
        await db.table("chat_resources")
        .select("id,kind,ref_id,title,summary,state")
        .eq("session_id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    cards = [_stored_card(r) for r in rows if (r.get("summary") or {}).get("message_id") == answer["id"]]
    yield _ev("done", DoneEvent(message_id=str(answer["id"]), resources=cards))


async def send_message(
    db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str, session_id: str, body: SendMessageRequest
) -> AsyncIterator[str]:
    """Steps 1-5 of TD 4.2 run here, so a refusal is a normal HTTP error; the returned generator streams the answer."""
    modes = list(body.modes)
    check_modes(modes)
    if not body.content.strip():  # CHAT-1: an empty or whitespace-only prompt is never sent
        raise AppError(422, "validation_error", "The message is empty.", field="content")
    session = await owned_session(db, user_id, session_id)
    cmid = str(body.client_message_id)

    existing = _rows(
        await db.table("chat_messages")
        .select("id")
        .eq("session_id", session_id)
        .eq("user_id", user_id)
        .eq("client_message_id", cmid)
        .eq("role", "user")
        .limit(1)
        .execute()
    )
    if existing:
        answer = await _stored_answer(db, user_id, session_id, str(existing[0]["id"]))
        if answer is not None:
            return _replay_events(db, user_id, session_id, answer)

    now = datetime.now(UTC)
    first = session.last_seq == 0
    n_ai = 1 + (1 if first else 0) + (1 if modes else 0)  # answer (+ title refinement) (+ parameter extraction)
    items = [*limits.build_items(cfg, user_id, "chat", now), *limits.gemini_items(cfg, user_id, now, n_ai)]
    await limits.charge(db, cfg, items, now)
    try:
        saved = cast(
            dict[str, Any],
            (
                await db.rpc(
                    "append_chat_message",
                    {
                        "p_user": user_id,
                        "p_session": session_id,
                        "p_client_message_id": cmid,
                        "p_role": "user",
                        "p_content": body.content,
                        "p_modes": modes,
                        "p_status": "complete",
                        "p_tokens": 0,
                    },
                ).execute()
            ).data,
        )
        started = cast(
            dict[str, Any],
            (
                await db.rpc(
                    "start_chat_generation", {"p_user": user_id, "p_session": session_id, "p_user_message": saved["id"]}
                ).execute()
            ).data,
        )
        fallback_title: str | None = None
        if first and session.title == DEFAULT_TITLE:
            fallback_title = title_from_prompt(body.content)
            await (
                db.table("chat_sessions")
                .update({"title": fallback_title})
                .eq("id", session_id)
                .eq("user_id", user_id)
                .eq("title", DEFAULT_TITLE)
                .execute()
            )
    except Exception:
        await limits.refund(db, items)  # nothing could be saved: no usable result
        raise
    if started["state"] != "started":
        await limits.refund(db, items)
        if started["state"] == "done":
            answer = await _stored_answer(db, user_id, session_id, str(saved["id"]))
            if answer is not None:
                return _replay_events(db, user_id, session_id, answer)
        raise AppError(409, "job_in_progress", "That message is already being answered.")

    turn = _Turn(
        user_id, session, cmid, str(saved["id"]), int(saved["seq"]), body.content, modes, items, fallback_title
    )
    if not modes:
        turn.offer = detect_offer(body.content)
    return _events(db, cfg, ai, turn)


async def _plain_flow(db: AsyncClient, ai: Gemini, turn: _Turn) -> AsyncGenerator[str]:
    try:
        learner_text = (await profile.learner_summary(db, turn.user_id)).text
    except Exception:  # personalisation is optional: fall back to the neutral default
        log.warning("learner summary unavailable; answering without personalisation")
        learner_text = ""
    turns, turn.overflow = await load_turns(db, turn.user_id, turn.session, turn.user_seq)
    contents = build_contents(learner_text, turn.session.summary, turns, turn.content)
    system = CHAT_SYSTEM + (OFFER_HINT if turn.offer else "")
    async with gemini_slot(db, turn.user_id):
        async for chunk in ai.stream_text(system=system, contents=contents, max_output_tokens=MAX_REPLY_TOKENS):
            turn.parts.append(chunk)
            yield _ev("token", TokenEvent(text=chunk))
    if not turn.text():
        raise AppError(502, "ai_invalid_output", "The assistant returned an empty answer. Please retry.")
    if turn.offer:
        turn.usage["offer"] = turn.offer


async def _modes_flow(db: AsyncClient, cfg: Settings, ai: Gemini, turn: _Turn) -> AsyncGenerator[str]:
    turns, turn.overflow = await load_turns(db, turn.user_id, turn.session, turn.user_seq)
    last_user = next((t.content for t in reversed(turns) if t.role == "user"), None)
    last_reply = next((t.content for t in reversed(turns) if t.role == "assistant"), None)
    async with gemini_slot(db, turn.user_id):
        params = await ai.generate_json(
            ChatParamsOut,
            system=EXTRACT_SYSTEM,
            max_output_tokens=300,
            prompt=build_extract_prompt(turn.content, turn.session.summary, last_user, last_reply),
        )
    if not params.topic.strip():  # CHAT-11: one clarifying question, no generation
        text = clarify_text(turn.modes)
        turn.parts.append(text)
        turn.usage["clarify"] = {"modes": turn.modes}
        yield _ev("token", TokenEvent(text=text))
        return
    req = request_from_params(params, turn.session.summary)
    lead = lead_in(turn.modes, req.topic) + "\n\n"
    turn.parts.append(lead)
    yield _ev("token", TokenEvent(text=lead))
    yield _ev("status", StatusEvent(stage="validating"))
    turn.mode_task = _spawn(run_modes(db, cfg, ai, turn.user_id, turn.session.id, turn.cmid, turn.modes, req))
    turn.outcomes = await asyncio.shield(turn.mode_task)
    turn.mode_task = None
    yield _ev("status", StatusEvent(stage="saving"))
    tail = _tail(turn)
    turn.parts.append(tail)
    yield _ev("token", TokenEvent(text=tail))
    if errors := _errors(turn.outcomes):
        turn.usage["errors"] = errors


def _failed(outcomes: list[ModeOutcome]) -> list[str]:
    """Modes that failed. A request already being processed is neither created nor failed: it must not change the text."""
    return [o.mode for o in outcomes if o.error and o.error.code != "job_in_progress"]


def _tail(turn: _Turn) -> str:
    return outcome_text([o.mode for o in turn.outcomes if o.ref or o.stored], _failed(turn.outcomes))


async def _events(db: AsyncClient, cfg: Settings, ai: Gemini, turn: _Turn) -> AsyncIterator[str]:
    error: AppError | None = None
    try:
        flow = _modes_flow(db, cfg, ai, turn) if turn.modes else _plain_flow(db, ai, turn)
        async with contextlib.aclosing(flow) as events:  # releases the Gemini slot even when we stop early
            async for event in events:
                yield event
    except (asyncio.CancelledError, GeneratorExit):
        with contextlib.suppress(asyncio.CancelledError):
            await _shield(_settle_stopped(db, ai, turn))
        raise
    except AppError as exc:
        error = exc
    except Exception:
        log.exception("chat message failed")
        error = AppError(500, "internal_error", "Something went wrong. Please retry.")
    if error is not None:
        await _shield(_settle_failed(db, turn, error))
        yield _ev("error", ErrorEvent(code=error.code, message=error.message))
        return
    done, seq = await _shield(_settle_complete(db, turn))
    yield _ev("done", done)
    with contextlib.suppress(asyncio.CancelledError):
        await _shield(_after_reply(db, ai, turn, seq))


async def _finish(db: AsyncClient, turn: _Turn, status: str, error: str | None) -> dict[str, Any]:
    text = turn.text()
    res = await db.rpc(
        "finish_chat_generation",
        {
            "p_user": turn.user_id,
            "p_session": turn.session.id,
            "p_user_message": turn.user_message_id,
            "p_content": text,
            "p_status": status,
            "p_tokens": _estimate_tokens(text),
            "p_modes": turn.modes,
            "p_resources": _resources_payload(turn.outcomes) if status == "complete" else [],
            "p_error": error,
        },
    ).execute()
    return cast(dict[str, Any], res.data)


async def _settle_complete(db: AsyncClient, turn: _Turn) -> tuple[DoneEvent, int]:
    info = await _finish(db, turn, "complete", None)
    message_id = info.get("assistant_message_id")
    usage = {**turn.usage, "tokens_estimate": _estimate_tokens(turn.text())}
    done = DoneEvent(message_id=message_id, attempt_id=None, resources=_cards(turn.outcomes, message_id), usage=usage)
    return done, int(info.get("seq") or 0)


async def _settle_failed(db: AsyncClient, turn: _Turn, error: AppError) -> None:
    await limits.refund(db, turn.items)  # no usable result (UL-10)
    await _finish(db, turn, "failed", error.code)


async def _settle_stopped(db: AsyncClient, ai: Gemini, turn: _Turn) -> None:
    """The client went away. A modes request already running is finished in the background (CHAT-7); otherwise the
    partial text is kept as 'stopped', and the charge is refunded when there is none."""
    if turn.mode_task is not None:
        try:
            turn.outcomes = await turn.mode_task
        except Exception:
            log.exception("background generation failed")
            turn.outcomes = []
        turn.parts.append(_tail(turn))
        turn.mode_task = None
        _done, seq = await _settle_complete(db, turn)
        await _after_reply(db, ai, turn, seq)
        return
    if turn.text():
        await _finish(db, turn, "stopped", None)
        return
    await limits.refund(db, turn.items)
    await _finish(db, turn, "failed", "cancelled")


# ---- after the reply: rolling summary and title (best effort, finished before the stream ends) -------------
async def _after_reply(db: AsyncClient, ai: Gemini, turn: _Turn, assistant_seq: int) -> None:
    if assistant_seq <= 0:
        return
    if assistant_seq % SUMMARY_EVERY == 0 or turn.overflow:
        try:
            await refresh_summary(db, ai, turn.user_id, turn.session.id, assistant_seq)
        except Exception as exc:  # a failed summary must not fail the answer
            log.warning("summary refresh failed", extra={"code": getattr(exc, "code", type(exc).__name__)})
    if turn.refine_title_from and assistant_seq == 2:
        try:
            await refine_title(db, ai, turn)
        except Exception as exc:
            log.warning("title refinement failed", extra={"code": getattr(exc, "code", type(exc).__name__)})


async def refresh_summary(db: AsyncClient, ai: Gemini, user_id: str, session_id: str, assistant_seq: int) -> bool:
    """Fold the messages after the stored summary into it, keeping the last turns verbatim (CHAT-25, TD 7.5)."""
    session = await owned_session(db, user_id, session_id)
    upto = max(0, assistant_seq - SUMMARY_KEEP_RECENT)
    if upto <= session.summary_through_seq:
        return False
    rows = _rows(
        await db.table("chat_messages")
        .select("seq,role,content")
        .eq("session_id", session_id)
        .eq("user_id", user_id)
        .gt("seq", session.summary_through_seq)
        .lte("seq", upto)
        .order("seq")
        .limit(CONTEXT_FETCH)
        .execute()
    )
    if not rows:
        return False
    through = int(rows[-1]["seq"])
    turns = [(str(r["role"]), str(r["content"])) for r in rows]
    async with gemini_slot(db, user_id):
        out = await ai.generate_json(
            SummaryOut,
            system=SUMMARY_SYSTEM,
            max_output_tokens=600,
            prompt=build_summary_prompt(session.summary, turns),
        )
    res = await db.rpc(
        "set_chat_summary",
        {"p_user": user_id, "p_session": session_id, "p_summary": out.summary.strip()[:3000], "p_through_seq": through},
    ).execute()
    return res.data is True


async def refine_title(db: AsyncClient, ai: Gemini, turn: _Turn) -> None:
    """One refinement after the first reply (CHAT-19). Skipped if the user renamed the chat in the meantime."""
    async with gemini_slot(db, turn.user_id):
        out = await ai.generate_json(
            TitleOut, system=TITLE_SYSTEM, max_output_tokens=40, prompt=build_title_prompt(turn.content, turn.text())
        )
    title = " ".join(out.title.split()).strip("\"' ")[:60]
    if title:
        await (
            db.table("chat_sessions")
            .update({"title": title})
            .eq("id", turn.session.id)
            .eq("user_id", turn.user_id)
            .eq("title", turn.refine_title_from)
            .execute()
        )


# ---- POST /generate -------------------------------------------------------------------------------------
async def generate(
    db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str, session_id: str, body: GenerateRequest
) -> GenerateResponse:
    """The offer button and per-mode Retry. Idempotent on client_message_id: a finished card is returned again
    without charging, a missing one is created once. Retry should reuse the original request id (SD3)."""
    modes = list(body.modes)
    check_modes(modes)
    session = await owned_session(db, user_id, session_id)
    cmid = str(body.client_message_id)
    topic = body.topic.strip()
    if not topic:
        raise AppError(422, "validation_error", "A topic is required.", field="topic")

    saved = cast(
        dict[str, Any],
        (
            await db.rpc(
                "append_chat_message",
                {
                    "p_user": user_id,
                    "p_session": session_id,
                    "p_client_message_id": cmid,
                    "p_role": "user",
                    "p_content": topic,
                    "p_modes": modes,
                    "p_status": "complete",
                    "p_tokens": 0,
                },
            ).execute()
        ).data,
    )
    if session.last_seq == 0 and session.title == DEFAULT_TITLE:
        await (
            db.table("chat_sessions")
            .update({"title": title_from_prompt(topic)})
            .eq("id", session_id)
            .eq("user_id", user_id)
            .eq("title", DEFAULT_TITLE)
            .execute()
        )

    o = body.options
    req = GenerationRequest(
        topic=topic[:300],
        count=_count(o.question_count),
        difficulty=o.difficulty,
        language=o.language,
        level=(o.level or "").strip() or None,
        goals=(o.goals or "").strip() or None,
        context=session.summary[:1500] + (f"\nStated level: {o.level}" if o.level else ""),
    )
    outcomes = await run_modes(db, cfg, ai, user_id, session_id, cmid, modes, req)
    errors = [x.error for x in outcomes if x.error]
    if errors and len(errors) == len(outcomes) and all(e.code in ("limit_reached", "job_in_progress") for e in errors):
        raise errors[0]  # 429 with resets_at (Contract 4.1), or 409 for a duplicate that is still running

    others = await _other_created_modes(db, user_id, session_id, cmid, modes)
    created = [x.mode for x in outcomes if x.ref or x.stored] + others
    text = outcome_text(created, _failed(outcomes))
    res = await db.rpc(
        "finish_chat_generation",
        {
            "p_user": user_id,
            "p_session": session_id,
            "p_user_message": saved["id"],
            "p_content": text,
            "p_status": "complete",
            "p_tokens": _estimate_tokens(text),
            "p_modes": modes,
            "p_resources": _resources_payload(outcomes),
            "p_error": None,
        },
    ).execute()
    message_id = cast(dict[str, Any], res.data).get("assistant_message_id")
    return GenerateResponse(cards=_cards(outcomes, message_id), errors=_errors(outcomes))


async def _other_created_modes(
    db: AsyncClient, user_id: str, session_id: str, cmid: str, requested: Sequence[str]
) -> list[str]:
    """Cards of the same request created by an earlier call (a Retry of one mode): they belong in the answer text."""
    rows = _rows(
        await db.table("chat_resources")
        .select("kind,ref_id")
        .eq("session_id", session_id)
        .eq("user_id", user_id)
        .eq("client_message_id", cmid)
        .execute()
    )
    kinds = {MODE_KIND[m] for m in requested}
    back = {v: k for k, v in MODE_KIND.items()}
    return [back[r["kind"]] for r in rows if r.get("ref_id") and r["kind"] not in kinds]
