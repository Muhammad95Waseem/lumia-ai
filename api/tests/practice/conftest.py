"""Fakes for the practice tests: a Supabase stand-in with tables and rpc handlers (TD 13.1)."""

from __future__ import annotations

import types
from collections.abc import Callable
from contextlib import asynccontextmanager
from typing import Any, TypeVar

import pytest


class Result:
    def __init__(self, data: Any) -> None:
        self.data = data


class Query:
    def __init__(self, db: PracticeDB, name: str) -> None:
        self.db, self.name = db, name
        self.op: str = "select"
        self.filters: list[tuple[str, Any]] = []
        self.payload: dict[str, Any] = {}
        self.order_by: tuple[str, bool] | None = None
        self.max_rows: int | None = None

    def select(self, *_a: Any, **_k: Any) -> Query:
        self.op = "select"
        return self

    def order(self, column: str, desc: bool = False) -> Query:
        self.order_by = (column, desc)
        return self

    def limit(self, n: int) -> Query:
        self.max_rows = n
        return self

    def eq(self, column: str, value: Any) -> Query:
        self.filters.append((column, value))
        return self

    def upsert(self, row: dict[str, Any], **_k: Any) -> Query:
        self.op, self.payload = "upsert", row
        return self

    def insert(self, row: dict[str, Any], **_k: Any) -> Query:
        self.op, self.payload = "insert", row
        return self

    def update(self, row: dict[str, Any], **_k: Any) -> Query:
        self.op, self.payload = "update", row
        return self

    def delete(self) -> Query:
        self.op = "delete"
        return self

    async def execute(self) -> Result:
        rows = self.db.tables.setdefault(self.name, [])
        hit = [r for r in rows if all(r.get(c) == v for c, v in self.filters)]
        self.db.calls.append((f"{self.name}.{self.op}", {"filters": list(self.filters), "row": self.payload}))
        if self.op == "select":
            if self.order_by:
                hit = sorted(hit, key=lambda r: r[self.order_by[0]], reverse=self.order_by[1])
            return Result([dict(r) for r in hit][: self.max_rows])
        if self.op == "upsert":
            rows[:] = [r for r in rows if r.get("user_id") != self.payload.get("user_id")]
            rows.append(dict(self.payload))
        elif self.op == "insert":
            rows.append(dict(self.payload))
        elif self.op == "update":
            for r in hit:
                r.update(self.payload)
        elif self.op == "delete":
            rows[:] = [r for r in rows if r not in hit]
        return Result([dict(self.payload)] if self.payload else [])


class Rpc:
    def __init__(self, db: PracticeDB, name: str, params: dict[str, Any]) -> None:
        self.db, self.name, self.params = db, name, params

    async def execute(self) -> Result:
        self.db.calls.append((self.name, self.params))
        handler = self.db.rpcs.get(self.name)
        return Result(handler(self.params) if callable(handler) else handler)


class PracticeDB:
    """`rpcs` maps a function name to a value or to a callable(params); `tables` holds rows by table name."""

    def __init__(
        self, rpcs: dict[str, Any] | None = None, tables: dict[str, list[dict[str, Any]]] | None = None
    ) -> None:
        self.rpcs: dict[str, Any] = rpcs or {}
        self.tables: dict[str, list[dict[str, Any]]] = tables or {}
        self.calls: list[tuple[str, Any]] = []

    def table(self, name: str) -> Query:
        return Query(self, name)

    def rpc(self, name: str, params: dict[str, Any]) -> Rpc:
        return Rpc(self, name, params)

    def called(self, name: str) -> list[Any]:
        return [p for n, p in self.calls if n == name]


Handler = Callable[[dict[str, Any]], Any]


# ---- Gemini and slot fakes (Batch 2) --------------------------------------------------------------------------
M = TypeVar("M")


class FakeAi:
    """Replies are returned in order; an Exception in the list is raised. Each call is recorded."""

    def __init__(self, *replies: Any) -> None:
        self.replies = list(replies)
        self.calls: list[dict[str, Any]] = []

    async def generate_json(self, schema: type[M], *, system: str, prompt: str, max_output_tokens: int = 4096) -> M:
        self.calls.append(
            {"schema": schema, "system": system, "prompt": prompt, "max_output_tokens": max_output_tokens}
        )
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        assert isinstance(reply, schema), f"expected a {schema.__name__} reply, got {type(reply).__name__}"
        return reply


@pytest.fixture
def slots(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Replace `gemini_slot` and `learner_summary` in practice.py; the list records one entry per slot entered."""
    from app.services import practice

    entered: list[str] = []

    @asynccontextmanager
    async def open_slot(db: Any, user_id: str) -> Any:
        entered.append(user_id)
        yield

    async def summary(db: Any, user_id: str) -> Any:
        return types.SimpleNamespace(text="learner: likes short examples")

    monkeypatch.setattr(practice, "gemini_slot", open_slot)
    monkeypatch.setattr(practice, "learner_summary", summary)
    return entered
