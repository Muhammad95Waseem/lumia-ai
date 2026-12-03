"""Fakes for the Agent 3 service tests. Agent 2's FakeDB only knows `rpc`; these also answer table queries, record
every call, and let a test inject results or errors per RPC name."""

from __future__ import annotations

import asyncio
import copy
import sys
import types
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any


class Result:
    def __init__(self, data: Any) -> None:
        self.data = data


class Rpc:
    def __init__(self, db: FakeDB, name: str, params: dict[str, Any]) -> None:
        self.db, self.name, self.params = db, name, params

    async def execute(self) -> Result:
        self.db.calls.append((self.name, self.params))
        self.db.trace.append(f"rpc:{self.name}")
        value = self.db.responses.get(self.name)
        if isinstance(value, BaseException):
            raise value
        if callable(value):
            value = value(self.params)
            if isinstance(value, BaseException):
                raise value
        return Result(copy.deepcopy(value))


class Query:
    def __init__(self, db: FakeDB, table: str) -> None:
        self.db, self.table = db, table
        self.op, self.values, self.filters = "select", None, []
        self.compare: list[tuple[str, str, Any]] = []
        self.order_by: tuple[str, bool] | None = None
        self.max_rows: int | None = None
        self.cols: list[str] | None = None

    def select(self, *a: Any, **_k: Any) -> Query:
        self.op = "select"
        cols = str(a[0]) if a else "*"
        self.cols = None if cols.strip() in ("", "*") or "(" in cols else [c.strip() for c in cols.split(",")]
        return self

    def insert(self, values: dict[str, Any] | list[dict[str, Any]]) -> Query:
        self.op, self.values = "insert", values
        return self

    def upsert(self, values: dict[str, Any], on_conflict: str | None = None, **_k: Any) -> Query:
        self.op, self.values, self.conflict = "upsert", values, [c for c in (on_conflict or "").split(",") if c]
        return self

    def update(self, values: dict[str, Any]) -> Query:
        self.op, self.values = "update", values
        return self

    def delete(self) -> Query:
        self.op = "delete"
        return self

    def eq(self, column: str, value: Any) -> Query:
        self.filters.append((column, value))
        return self

    def in_(self, column: str, values: list[Any]) -> Query:
        self.filters.append((column, tuple(values)))
        return self

    def limit(self, n: int) -> Query:
        self.max_rows = n
        return self

    def order(self, column: str, desc: bool = False, **_k: Any) -> Query:
        self.order_by = (column, desc)
        return self

    def gt(self, column: str, value: Any) -> Query:
        self.compare.append((column, "gt", value))
        return self

    def gte(self, column: str, value: Any) -> Query:
        self.compare.append((column, "gte", value))
        return self

    def lt(self, column: str, value: Any) -> Query:
        self.compare.append((column, "lt", value))
        return self

    def lte(self, column: str, value: Any) -> Query:
        self.compare.append((column, "lte", value))
        return self

    def _match(self, row: dict[str, Any]) -> bool:
        for column, value in self.filters:
            if isinstance(value, tuple):
                if str(row.get(column)) not in {str(v) for v in value}:
                    return False
            elif str(row.get(column)) != str(value):
                return False
        ops = {
            "gt": lambda a, b: a > b,
            "gte": lambda a, b: a >= b,
            "lt": lambda a, b: a < b,
            "lte": lambda a, b: a <= b,
        }
        return all(row.get(c) is not None and ops[o](row[c], v) for c, o, v in self.compare)

    async def execute(self) -> Result:
        self.db.queries.append((self.table, self.op))
        rows = self.db.tables.setdefault(self.table, [])
        if self.op == "upsert" and isinstance(self.values, dict):
            same = (
                [r for r in rows if all(str(r.get(c)) == str(self.values.get(c)) for c in self.conflict)]
                if self.conflict
                else []
            )
            if same:
                same[0].update(self.values)
            else:
                rows.append({**self.db.defaults.get(self.table, dict)(), **copy.deepcopy(self.values)})
            return Result([copy.deepcopy(self.values)])
        if self.op == "insert":
            make = self.db.defaults.get(self.table, dict)
            new = [
                {**make(), **r}
                for r in (self.values if isinstance(self.values, list) else [self.values])
                if isinstance(r, dict)
            ]
            rows.extend(copy.deepcopy(new))
            return Result(copy.deepcopy(new))
        matching = [r for r in rows if self._match(r)]
        if self.order_by:
            matching.sort(key=lambda r: r[self.order_by[0]], reverse=self.order_by[1])  # type: ignore[index]
        if self.max_rows is not None and self.op == "select":
            matching = matching[: self.max_rows]
        if self.op == "update" and isinstance(self.values, dict):
            for r in matching:
                r.update(self.values)
        if self.op == "delete":
            self.db.tables[self.table] = [r for r in rows if r not in matching]
        if self.op == "select" and self.cols:  # PostgREST returns only the selected columns
            matching = [{c: r[c] for c in self.cols if c in r} for r in matching]
        return Result(copy.deepcopy(matching))


class FakeDB:
    """`responses` maps an RPC name to a value, an exception to raise, or a function of the params."""

    def __init__(
        self, tables: dict[str, list[dict[str, Any]]] | None = None, trace: list[str] | None = None, **responses: Any
    ) -> None:
        self.trace = trace if trace is not None else []
        self.defaults: dict[str, Callable[[], dict[str, Any]]] = {}  # column defaults for inserted rows, per table
        self.tables = tables or {}
        self.responses: dict[str, Any] = responses
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.queries: list[tuple[str, str]] = []

    def rpc(self, name: str, params: dict[str, Any]) -> Rpc:
        return Rpc(self, name, params)

    def table(self, name: str) -> Query:
        return Query(self, name)

    def called(self, name: str) -> list[dict[str, Any]]:
        return [p for n, p in self.calls if n == name]

    def tables_read(self) -> set[str]:
        return {t for t, _ in self.queries}


class FakeAi:
    """Stands in for `Gemini`. `json_replies` are returned (or raised, when exceptions) in order."""

    def __init__(
        self,
        json_replies: list[Any] | None = None,
        stream: list[str] | None = None,
        stream_error: BaseException | None = None,
        delay: float = 0.0,
    ) -> None:
        self.delay = delay
        self.json_replies = list(json_replies or [])
        self.stream = stream or []
        self.stream_error = stream_error
        self.json_calls: list[dict[str, Any]] = []
        self.stream_calls: list[dict[str, Any]] = []

    async def generate_json(self, schema: type, *, system: str, prompt: str, max_output_tokens: int = 4096) -> Any:
        self.json_calls.append({"schema": schema, "system": system, "prompt": prompt, "max": max_output_tokens})
        reply = self.json_replies.pop(0)
        if isinstance(reply, BaseException):
            raise reply
        return reply() if callable(reply) else reply

    async def stream_text(
        self, *, system: str, contents: list[Any], max_output_tokens: int = 1024
    ) -> AsyncIterator[str]:
        self.stream_calls.append({"system": system, "contents": contents, "max": max_output_tokens})
        for chunk in self.stream:
            if self.delay:
                await asyncio.sleep(self.delay)
            yield chunk
        if self.stream_error:
            raise self.stream_error


class FakeLimits:
    """Replaces `app.limits` inside a service: records what was charged and refunded, can refuse a charge."""

    def __init__(self, fail: BaseException | None = None, trace: list[str] | None = None) -> None:
        self.trace = trace if trace is not None else []
        self.fail = fail
        self.charged: list[list[dict[str, Any]]] = []
        self.refunded: list[list[dict[str, Any]]] = []

    def build_items(self, _cfg: Any, user_id: str, activity: str, _now: Any, n: int = 1) -> list[dict[str, Any]]:
        return [{"owner": user_id, "window": "d:x", "activity": activity, "limit": 5, "n": n}]

    def gemini_items(self, _cfg: Any, user_id: str, _now: Any, n: int = 1) -> list[dict[str, Any]]:
        return [{"owner": user_id, "window": "d:x", "activity": "gemini", "limit": 80, "n": n}]

    async def charge(self, _db: Any, _cfg: Any, items: list[dict[str, Any]], _now: Any = None) -> list[dict[str, Any]]:
        self.trace.append("charge:" + "+".join(str(i["activity"]) for i in items))
        if self.fail:
            raise self.fail
        self.charged.append(items)
        return items

    async def refund(self, _db: Any, items: list[dict[str, Any]]) -> None:
        self.trace.append("refund:" + "+".join(str(i["activity"]) for i in items))
        self.refunded.append(items)


@asynccontextmanager
async def no_slot(_db: Any, _user_id: str) -> AsyncIterator[None]:
    """Stands in for `gemini_slot`."""
    yield


StepFn = Callable[..., Any]


# ---- a stateful chat backend: the SQL functions of migrations 0033 and the baseline, in simplified Python --------------
def install_services(monkeypatch: Any, **modules: Any) -> None:
    """Make `from app.services import practice` (another agent's module) resolve to a fake."""
    import app.services as services_pkg

    for name, attrs in modules.items():
        fake = types.SimpleNamespace(**attrs)
        monkeypatch.setitem(sys.modules, f"app.services.{name}", fake)
        # `from app.services import x` reads the package attribute first, so a real module imported by an earlier test
        # would otherwise win over the fake.
        monkeypatch.setattr(services_pkg, name, fake, raising=False)


def parse_sse(chunk: str) -> tuple[str, dict[str, Any]]:
    import json

    lines = chunk.strip().split("\n")
    return lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: "))


def text_of(content: Any) -> str:
    return str(content.parts[0].text)


class ChatDB(FakeDB):
    def __init__(
        self,
        user_id: str,
        session_id: str,
        trace: list[str] | None = None,
        last_seq: int = 0,
        summary: str = "",
        summary_through_seq: int = 0,
        title: str = "New chat",
    ) -> None:
        now = "2026-11-28T10:00:00+00:00"
        super().__init__(
            {
                "chat_sessions": [
                    {
                        "id": session_id,
                        "user_id": user_id,
                        "title": title,
                        "summary": summary,
                        "summary_through_seq": summary_through_seq,
                        "last_seq": last_seq,
                        "created_at": now,
                        "updated_at": now,
                    }
                ],
                "chat_messages": [],
                "chat_generations": [],
                "chat_resources": [],
            },
            trace,
        )
        self.n = 0
        self.defaults["chat_sessions"] = lambda: {
            "id": self._id("sess"),
            "title": "New chat",
            "summary": "",
            "summary_through_seq": 0,
            "last_seq": 0,
            "created_at": now,
            "updated_at": now,
        }
        for name in (
            "append_chat_message",
            "start_chat_generation",
            "claim_chat_resource",
            "release_chat_resource",
            "finish_chat_generation",
            "set_chat_summary",
            "delete_chat_session",
        ):
            self.responses[name] = getattr(self, "_" + name)

    def _id(self, prefix: str) -> str:
        self.n += 1
        return f"{prefix}-{self.n}"

    def session(self) -> dict[str, Any]:
        return self.tables["chat_sessions"][0]

    def seed_messages(self, texts: list[str]) -> None:
        """Pre-existing history: alternating user / assistant, seq 1.."""
        for i, text in enumerate(texts, start=1):
            self.tables["chat_messages"].append(
                {
                    "id": f"seed-{i}",
                    "session_id": self.session()["id"],
                    "user_id": self.session()["user_id"],
                    "seq": i,
                    "client_message_id": f"seed-cm-{i}",
                    "role": "user" if i % 2 else "assistant",
                    "content": text,
                    "modes": [],
                    "status": "complete",
                    "tokens": 0,
                }
            )
        self.session()["last_seq"] = len(texts)

    # -- baseline append_chat_message
    def _append(
        self, p: dict[str, Any], role: str, content: str, cmid: str, modes: list[str], status: str
    ) -> dict[str, Any]:
        for m in self.tables["chat_messages"]:
            if m["session_id"] == p["p_session"] and m["client_message_id"] == cmid and m["role"] == role:
                return m
        s = self.session()
        s["last_seq"] += 1
        m = {
            "id": self._id("msg"),
            "session_id": p["p_session"],
            "user_id": p["p_user"],
            "seq": s["last_seq"],
            "client_message_id": cmid,
            "role": role,
            "content": content,
            "modes": modes,
            "status": status,
            "tokens": 0,
        }
        self.tables["chat_messages"].append(m)
        return m

    def _append_chat_message(self, p: dict[str, Any]) -> dict[str, Any]:
        return self._append(p, p["p_role"], p["p_content"], p["p_client_message_id"], p["p_modes"], p["p_status"])

    def _gen(self, user_message: str) -> dict[str, Any] | None:
        return next((g for g in self.tables["chat_generations"] if g["user_message_id"] == user_message), None)

    def _start_chat_generation(self, p: dict[str, Any]) -> dict[str, Any]:
        g = self._gen(p["p_user_message"])
        if g is None:
            g = {
                "id": self._id("gen"),
                "session_id": p["p_session"],
                "user_id": p["p_user"],
                "user_message_id": p["p_user_message"],
                "assistant_message_id": None,
                "status": "running",
                "stages": {"attempt": 1},
                "error_code": None,
            }
            self.tables["chat_generations"].append(g)
            return {"state": "started", "generation_id": g["id"], "assistant_message_id": None}
        if g["assistant_message_id"] or g["status"] == "done":
            return {"state": "done", "generation_id": g["id"], "assistant_message_id": g["assistant_message_id"]}
        if g["status"] == "running":
            return {"state": "in_progress", "generation_id": g["id"], "assistant_message_id": None}
        g.update(status="running", error_code=None, stages={"attempt": g["stages"].get("attempt", 1) + 1})
        return {"state": "started", "generation_id": g["id"], "assistant_message_id": None}

    def _claim_chat_resource(self, p: dict[str, Any]) -> dict[str, Any]:
        for r in self.tables["chat_resources"]:
            if r["session_id"] == p["p_session"] and r["client_message_id"] == p["p_cmid"] and r["kind"] == p["p_kind"]:
                if r.get("ref_id"):
                    return {
                        "state": "done",
                        "id": r["id"],
                        "kind": r["kind"],
                        "ref_id": r["ref_id"],
                        "title": r["title"],
                        "summary": r["summary"],
                        "resource_state": r["state"],
                    }
                return {"state": "in_progress", "id": r["id"]}
        row = {
            "id": self._id("res"),
            "session_id": p["p_session"],
            "user_id": p["p_user"],
            "kind": p["p_kind"],
            "client_message_id": p["p_cmid"],
            "ref_id": None,
            "title": "",
            "summary": {},
            "state": "available",
        }
        self.tables["chat_resources"].append(row)
        return {"state": "claimed", "id": row["id"]}

    def _release_chat_resource(self, p: dict[str, Any]) -> None:
        self.tables["chat_resources"] = [
            r for r in self.tables["chat_resources"] if not (r["id"] == p["p_resource"] and not r.get("ref_id"))
        ]

    def _finish_chat_generation(self, p: dict[str, Any]) -> dict[str, Any]:
        um = next(m for m in self.tables["chat_messages"] if m["id"] == p["p_user_message"])
        am = None
        if p["p_status"] in ("complete", "stopped") and p["p_content"].strip():
            am = self._append(p, "assistant", p["p_content"], um["client_message_id"], p["p_modes"], p["p_status"])
            if p["p_status"] == "complete" and am["content"] != p["p_content"]:
                am["content"] = p["p_content"]
        for r in p["p_resources"]:
            row = next(x for x in self.tables["chat_resources"] if x["id"] == r["id"])
            row.update(
                ref_id=r["ref_id"],
                title=r["title"],
                summary={**r["summary"], **({"message_id": am["id"]} if am else {})},
            )
        status = "failed" if am is None else ("stopped" if p["p_status"] == "stopped" else "done")
        g = self._gen(um["id"])
        if g is None:
            g = {
                "id": self._id("gen"),
                "session_id": p["p_session"],
                "user_id": p["p_user"],
                "user_message_id": um["id"],
                "stages": {},
            }
            self.tables["chat_generations"].append(g)
        g.update(
            assistant_message_id=am["id"] if am else None,
            status=status,
            error_code=p["p_error"] if status == "failed" else None,
        )
        return {
            "generation_id": g["id"],
            "status": status,
            "assistant_message_id": am["id"] if am else None,
            "seq": am["seq"] if am else None,
        }

    def _set_chat_summary(self, p: dict[str, Any]) -> bool:
        s = self.session()
        if s["summary_through_seq"] <= p["p_through_seq"]:
            s.update(summary=p["p_summary"], summary_through_seq=p["p_through_seq"])
            return True
        return False

    def _delete_chat_session(self, p: dict[str, Any]) -> bool:
        found = self.session()["id"] == p["p_session"] and self.session()["user_id"] == p["p_user"]
        if found:
            for t in ("chat_sessions", "chat_messages", "chat_generations", "chat_resources"):
                self.tables[t] = []
        return found
