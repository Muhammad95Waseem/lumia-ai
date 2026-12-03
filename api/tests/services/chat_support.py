"""Helpers shared by the chat tests: a wired-up fake backend, request builders and an SSE collector."""

from __future__ import annotations

import types
from typing import Any
from uuid import uuid4

from app.schemas.chat import GenerateOptions, GenerateRequest, SendMessageRequest
from app.schemas.common import ResourceRef
from app.services import chat
from tests.services.fakes import ChatDB, FakeAi, FakeLimits, no_slot, parse_sse

UID = "11111111-1111-1111-1111-111111111111"
OTHER = "99999999-9999-9999-9999-999999999999"
SID = "33333333-3333-3333-3333-333333333333"


def setup(
    monkeypatch: Any, learner: str = "", lim: FakeLimits | None = None, **db_kwargs: Any
) -> tuple[ChatDB, FakeLimits, list[str]]:
    """A chat backend, fake limits and no Gemini slot, all writing into one shared call trace."""
    trace: list[str] = []
    db = ChatDB(UID, SID, trace, **db_kwargs)
    limits = lim or FakeLimits(trace=trace)
    limits.trace = trace

    async def learner_summary(_db: Any, _user_id: str) -> Any:
        return types.SimpleNamespace(text=learner)

    monkeypatch.setattr(chat, "limits", limits)
    monkeypatch.setattr(chat, "gemini_slot", no_slot)
    monkeypatch.setattr(chat, "profile", types.SimpleNamespace(learner_summary=learner_summary))
    return db, limits, trace


def msg(content: str = "Explain recursion", modes: list[str] | None = None, cmid: Any = None) -> SendMessageRequest:
    return SendMessageRequest(client_message_id=cmid or uuid4(), content=content, modes=modes or [])


async def run(db: ChatDB, ai: FakeAi, body: SendMessageRequest, user: str = UID) -> list[tuple[str, dict[str, Any]]]:
    gen = await chat.send_message(db, None, ai, user, SID, body)  # type: ignore[arg-type]
    return [parse_sse(chunk) async for chunk in gen]


def gen_req(modes: list[str], topic: str = "loops", cmid: Any = None, **options: Any) -> GenerateRequest:
    return GenerateRequest(
        client_message_id=cmid or uuid4(), modes=modes, topic=topic, options=GenerateOptions(**options)
    )


def full_text(events: list[tuple[str, dict[str, Any]]]) -> str:
    return "".join(d["text"] for k, d in events if k == "token")


class Practice:
    """A fake `app.services.practice` that records its calls; `quiz_error` / `task_error` make a mode fail."""

    def __init__(
        self, quiz_error: BaseException | None = None, task_error: BaseException | None = None, delay: float = 0.0
    ) -> None:
        self.quiz_error, self.task_error, self.delay = quiz_error, task_error, delay
        self.quiz_calls: list[dict[str, Any]] = []
        self.task_calls: list[dict[str, Any]] = []

    async def generate_quiz(self, _db: Any, _cfg: Any, _ai: Any, user_id: str, **kw: Any) -> ResourceRef:
        import asyncio

        self.quiz_calls.append({"user_id": user_id, **kw})
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.quiz_error:
            raise self.quiz_error
        return ResourceRef(
            ref_id=f"eph-quiz-{len(self.quiz_calls)}", kind="quiz", title="Loops quiz", summary={"count": kw["count"]}
        )

    async def generate_task(self, _db: Any, _cfg: Any, _ai: Any, user_id: str, **kw: Any) -> ResourceRef:
        import asyncio

        self.task_calls.append({"user_id": user_id, **kw})
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.task_error:
            raise self.task_error
        return ResourceRef(
            ref_id=f"eph-task-{len(self.task_calls)}", kind="task", title="Loops task", summary={"language": "python"}
        )

    def module(self) -> dict[str, Any]:
        return {"generate_quiz": self.generate_quiz, "generate_task": self.generate_task}


class Courses:
    def __init__(self, error: BaseException | None = None) -> None:
        self.error = error
        self.calls: list[dict[str, Any]] = []

    async def start_course(self, _db: Any, _cfg: Any, user_id: str, **kw: Any) -> Any:
        self.calls.append({"user_id": user_id, **kw})
        if self.error:
            raise self.error
        return types.SimpleNamespace(job_id="job-1", course_id="course-1", reused=False)

    def module(self) -> dict[str, Any]:
        return {"start_course": self.start_course}
