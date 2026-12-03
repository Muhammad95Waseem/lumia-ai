import asyncio
import json
from collections.abc import AsyncIterator

import pytest

from app import sse as sse_module
from app.sse import _with_heartbeat, sse, sse_response


def test_sse_frame_format() -> None:
    frame = sse("token", {"text": "héllo"})
    assert frame.startswith("event: token\ndata: ") and frame.endswith("\n\n")
    assert json.loads(frame.split("data: ")[1]) == {"text": "héllo"}


def test_response_headers() -> None:
    async def empty() -> AsyncIterator[str]:
        return
        yield ""

    r = sse_response(empty())
    assert r.media_type == "text/event-stream" and r.headers["cache-control"] == "no-cache, no-transform"
    assert r.headers["x-accel-buffering"] == "no"


async def test_passes_chunks_through_in_order() -> None:
    async def gen() -> AsyncIterator[str]:
        for i in range(3):
            yield f"c{i}"

    assert [c async for c in _with_heartbeat(gen())] == ["c0", "c1", "c2"]


async def test_heartbeat_when_the_generator_is_silent(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sse_module, "HEARTBEAT_SECONDS", 0.02)

    async def slow() -> AsyncIterator[str]:
        await asyncio.sleep(0.1)
        yield "late"

    out = [c async for c in _with_heartbeat(slow())]
    assert out[-1] == "late" and out.count(": ping\n\n") >= 2


async def test_generator_error_reaches_the_consumer() -> None:
    async def failing() -> AsyncIterator[str]:
        yield "a"
        raise ValueError("boom")

    seen: list[str] = []
    with pytest.raises(ValueError, match="boom"):
        async for c in _with_heartbeat(failing()):
            seen.append(c)
    assert seen == ["a"]


async def test_cancellation_reaches_the_generator_so_it_can_refund() -> None:
    cleaned = asyncio.Event()

    async def gen() -> AsyncIterator[str]:
        try:
            yield "start"
            await asyncio.sleep(10)
            yield "never"
        except asyncio.CancelledError:
            cleaned.set()  # the handler of TD 4.6: mark failed, refund, re-raise
            raise

    async def consume() -> None:
        async for _ in _with_heartbeat(gen()):
            pass

    task = asyncio.create_task(consume())
    await asyncio.sleep(0.05)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert cleaned.is_set()
