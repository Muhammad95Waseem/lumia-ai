"""Server-sent events helpers (TD 4.11, 5.5)."""

import asyncio
import contextlib
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi.responses import StreamingResponse

HEARTBEAT_SECONDS = 15.0
_END = object()


def sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


async def _with_heartbeat(gen: AsyncIterator[str]) -> AsyncIterator[str]:
    """Yield the generator's chunks and a `: ping` comment whenever it is silent for HEARTBEAT_SECONDS.

    The generator runs in its own task so a slow Gemini call cannot starve the heartbeat. When the client
    disconnects, this wrapper is cancelled and the cancellation is passed on to the generator, whose own
    handler marks the generation failed and refunds (TD 4.6)."""
    queue: asyncio.Queue[object] = asyncio.Queue()

    async def pump() -> None:
        try:
            async for chunk in gen:
                await queue.put(chunk)
            await queue.put(_END)
        except Exception as exc:  # re-raised by the consumer below
            await queue.put(exc)

    task = asyncio.create_task(pump())
    try:
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), HEARTBEAT_SECONDS)
            except TimeoutError:
                yield ": ping\n\n"
                continue
            if item is _END:
                return
            if isinstance(item, Exception):
                raise item
            yield str(item)
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


def sse_response(gen: AsyncIterator[str]) -> StreamingResponse:
    return StreamingResponse(
        _with_heartbeat(gen),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
