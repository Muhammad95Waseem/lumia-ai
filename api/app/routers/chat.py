"""Chat endpoints (Contract 4.1). Logic lives in app/services/chat.py; history is read by the browser through RLS."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Response
from fastapi.responses import StreamingResponse

from app.deps import Ai, Cfg, Db, User
from app.schemas.chat import ChatSession, GenerateRequest, GenerateResponse, RenameSessionRequest, SendMessageRequest
from app.services import chat
from app.sse import sse_response

router = APIRouter()


@router.post("/api/v1/chat/sessions", response_model=ChatSession, status_code=201)
async def create_session(user: User, db: Db) -> ChatSession:
    return await chat.create_session(db, user.id)


@router.patch("/api/v1/chat/sessions/{session_id}", response_model=ChatSession)
async def rename_session(session_id: UUID, body: RenameSessionRequest, user: User, db: Db) -> ChatSession:
    return await chat.rename_session(db, user.id, str(session_id), body.title)


@router.delete("/api/v1/chat/sessions/{session_id}", status_code=204)
async def delete_session(session_id: UUID, user: User, db: Db) -> Response:
    await chat.delete_session(db, user.id, str(session_id))
    return Response(status_code=204)


@router.post("/api/v1/chat/sessions/{session_id}/messages")
async def send_message(
    session_id: UUID, body: SendMessageRequest, user: User, db: Db, cfg: Cfg, ai: Ai
) -> StreamingResponse:
    """SSE: token / status / done / error events (TD 5.5). The `chat` allowance and the Gemini backstop are charged
    before the stream starts, so a full counter is a plain 429 with `resets_at`."""
    return sse_response(await chat.send_message(db, cfg, ai, user.id, str(session_id), body))


@router.post("/api/v1/chat/sessions/{session_id}/generate", response_model=GenerateResponse)
async def generate(session_id: UUID, body: GenerateRequest, user: User, db: Db, cfg: Cfg, ai: Ai) -> GenerateResponse:
    return await chat.generate(db, cfg, ai, user.id, str(session_id), body)
