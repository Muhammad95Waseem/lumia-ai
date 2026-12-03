"""Test fixtures shared by every agent: environment, FakeDB (tables, rpc, auth admin), FakeAI and a router client.

Other agents copy this file: `client` mounts the real app with the database, Gemini and authentication replaced by
fakes. Authenticate as a user with `headers_for(USER_A)`; there is no token to forge in router tests.
"""

import os
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from typing import Annotated, Any

import pytest
from fastapi import Header
from fastapi.testclient import TestClient

ENV = {
    "APP_ENV": "local",
    "ALLOWED_ORIGINS": '["http://localhost:3000"]',
    "SUPABASE_URL": "https://abc.supabase.co",
    "SUPABASE_SECRET_KEY": "sb_secret_" + "x" * 30,
    "GEMINI_API_KEY": "test-key",
    "GEMINI_MODEL": "test-model",
    "SANDBOX_SNAPSHOT_ID": "snap_1",
    "CRON_SECRET": "c" * 32,
    "INTERNAL_API_SECRET": "i" * 32,
    "WORKFLOW_START_SECRET": "w" * 32,
    "WEB_INTERNAL_URL": "http://localhost:3001",
}
for _k, _v in ENV.items():
    os.environ.setdefault(_k, _v)

USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
NOW = datetime(2026, 11, 28, 10, 0, tzinfo=UTC)


def headers_for(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {user_id}"}


class FakeResult:
    def __init__(self, data: Any, count: int | None = None) -> None:
        self.data, self.count = data, count


DEFAULTS: dict[str, dict[str, Any]] = {
    "subject_topics": {"status": "not_started"},
    "reminders": {"completed": False},
}


class FakeQuery:
    """The slice of the PostgREST builder the application uses, over in-memory rows."""

    def __init__(self, db: "FakeDB", table: str) -> None:
        self.db, self.table = db, table
        self.op, self.payload, self.columns = "select", None, "*"
        self.filters: list[tuple[str, str, Any]] = []
        self.count_mode = self.head = False
        self.order_by: tuple[str, bool] | None = None
        self.limit_n: int | None = None
        self.upsert_args: dict[str, Any] = {}

    def select(self, *columns: str, count: Any = None, head: bool | None = None) -> "FakeQuery":
        self.op, self.columns, self.count_mode, self.head = "select", ",".join(columns) or "*", bool(count), bool(head)
        return self

    def insert(self, json: Any) -> "FakeQuery":
        self.op, self.payload = "insert", json
        return self

    def update(self, json: Any) -> "FakeQuery":
        self.op, self.payload = "update", json
        return self

    def upsert(self, json: Any, *, on_conflict: str = "", ignore_duplicates: bool = False, **_: Any) -> "FakeQuery":
        self.op, self.payload = "upsert", json
        self.upsert_args = {"on_conflict": [c for c in on_conflict.split(",") if c], "ignore": ignore_duplicates}
        return self

    def delete(self) -> "FakeQuery":
        self.op = "delete"
        return self

    def eq(self, column: str, value: Any) -> "FakeQuery":
        self.filters.append((column, "eq", value))
        return self

    def in_(self, column: str, values: list[Any]) -> "FakeQuery":
        self.filters.append((column, "in", values))
        return self

    def gte(self, column: str, value: Any) -> "FakeQuery":
        self.filters.append((column, "gte", value))
        return self

    def order(self, column: str, *, desc: bool = False) -> "FakeQuery":
        self.order_by = (column, desc)
        return self

    def limit(self, n: int) -> "FakeQuery":
        self.limit_n = n
        return self

    def _match(self, row: dict[str, Any]) -> bool:
        for column, kind, value in self.filters:
            have = row.get(column)
            if kind == "eq" and str(have) != str(value):
                return False
            if kind == "in" and str(have) not in {str(v) for v in value}:
                return False
            if kind == "gte" and not (have is not None and str(have) >= str(value)):
                return False
        return True

    def _new_row(self, data: dict[str, Any]) -> dict[str, Any]:
        now = datetime.now(UTC).isoformat()
        return {"id": str(uuid.uuid4()), "created_at": now, "updated_at": now, **DEFAULTS.get(self.table, {}), **data}

    async def execute(self) -> FakeResult:
        rows = self.db.tables.setdefault(self.table, [])
        self.db.queries.append((self.table, self.op, list(self.filters), self.payload))
        failure = self.db.raise_on.get((self.table, self.op))
        if failure is not None:
            raise failure
        if self.op == "select":
            found = [r for r in rows if self._match(r)]
            if self.order_by:
                found.sort(key=lambda r: str(r.get(self.order_by[0])), reverse=self.order_by[1])
            total = len(found)
            if self.limit_n is not None:
                found = found[: self.limit_n]
            cols = None if self.columns == "*" else self.columns.split(",")
            data = [dict(r) if cols is None else {c: r.get(c) for c in cols} for r in found]
            return FakeResult([] if self.head else data, total if self.count_mode else None)
        if self.op == "insert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            created = [self._new_row(i) for i in items]
            rows.extend(created)
            return FakeResult([dict(r) for r in created])
        if self.op == "upsert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            out: list[dict[str, Any]] = []
            keys: list[str] = self.upsert_args["on_conflict"]
            for item in items:
                same = next((r for r in rows if keys and all(str(r.get(k)) == str(item.get(k)) for k in keys)), None)
                if same is None:
                    new = self._new_row(item)
                    rows.append(new)
                    out.append(dict(new))
                elif not self.upsert_args["ignore"]:
                    same.update(item)
                    out.append(dict(same))
            return FakeResult(out)
        if self.op == "update":
            hit = [r for r in rows if self._match(r)]
            for r in hit:
                r.update(self.payload)
            return FakeResult([dict(r) for r in hit])
        removed = [r for r in rows if self._match(r)]  # delete
        self.db.tables[self.table] = [r for r in rows if r not in removed]
        return FakeResult([dict(r) for r in removed])


class FakeRpc:
    def __init__(self, db: "FakeDB", name: str, params: dict[str, Any]) -> None:
        self.db, self.name, self.params = db, name, params

    async def execute(self) -> FakeResult:
        self.db.calls.append((self.name, self.params))
        handler = self.db.responses.get(self.name)
        if isinstance(handler, Exception):
            raise handler
        return FakeResult(handler(self.params) if callable(handler) else handler)


class FakeAuthAdmin:
    def __init__(self, db: "FakeDB") -> None:
        self.db = db

    async def sign_out(self, jwt: str, scope: str = "global") -> None:
        self.db.order.append("sign_out")
        if "sign_out" in self.db.auth_failures:
            raise self.db.auth_failures["sign_out"]

    async def delete_user(self, id: str, should_soft_delete: bool = False) -> None:  # noqa: A002
        self.db.order.append("delete_user")
        if "delete_user" in self.db.auth_failures:
            raise self.db.auth_failures["delete_user"]
        for table, rows in self.db.tables.items():  # the foreign keys cascade
            self.db.tables[table] = [r for r in rows if r.get("user_id") != id and r.get("owner") != id]


class FakeAuth:
    def __init__(self, db: "FakeDB") -> None:
        self.admin = FakeAuthAdmin(db)


class FakeDB:
    """Stands in for the Supabase AsyncClient. `FakeDB(consume_quotas=None)` sets rpc responses by name; a response
    may be a value, a callable taking the params, or an exception to raise. `tables` holds rows by table name."""

    def __init__(self, **responses: Any) -> None:
        self.responses: dict[str, Any] = responses
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.queries: list[tuple[str, str, list[tuple[str, str, Any]], Any]] = []
        self.tables: dict[str, list[dict[str, Any]]] = {}
        self.raise_on: dict[tuple[str, str], Exception] = {}
        self.auth_failures: dict[str, Exception] = {}
        self.order: list[str] = []
        self.auth = FakeAuth(self)

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self, name)

    def rpc(self, name: str, params: dict[str, Any] | None = None) -> FakeRpc:
        if name == "purge_user_data":
            self.order.append("purge_user_data")
        return FakeRpc(self, name, params or {})

    def called(self, name: str) -> list[dict[str, Any]]:
        return [p for n, p in self.calls if n == name]


class FakeAI:
    """Stands in for app.gemini.Gemini. Queue results (a model instance or an exception) with `will_return`."""

    def __init__(self) -> None:
        self.queue: list[Any] = []
        self.prompts: list[tuple[str, str]] = []

    def will_return(self, *results: Any) -> None:
        self.queue.extend(results)

    async def generate_json(self, schema: type, *, system: str, prompt: str, max_output_tokens: int = 4096) -> Any:
        self.prompts.append((system, prompt))
        result = self.queue.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


@pytest.fixture
def settings() -> Any:
    from app.config import get_settings

    return get_settings()


@pytest.fixture
def db() -> FakeDB:
    return FakeDB(consume_quotas=None, purge_expired={}, acquire_slot="slot-1", release_slot=None)


@pytest.fixture
def ai() -> FakeAI:
    return FakeAI()


@pytest.fixture
def claims_override() -> dict[str, dict[str, Any]]:
    """Per-user claims merged into the fake verified session (for example a stale `amr` timestamp)."""
    return {}


@pytest.fixture
def client(db: FakeDB, ai: FakeAI, claims_override: dict[str, dict[str, Any]]) -> Iterator[TestClient]:
    """The real app with the database, Gemini and authentication replaced. Not started: no lifespan."""
    from app import auth
    from app.deps import get_db, get_gemini
    from app.errors import AppError
    from app.main import app

    def whom(authorization: str | None) -> str:
        if not authorization or not authorization.startswith("Bearer "):
            raise AppError(401, "unauthenticated", "Please sign in.")
        return authorization.removeprefix("Bearer ")

    def fake_user(authorization: Annotated[str | None, Header()] = None) -> auth.CurrentUser:
        return auth.CurrentUser(id=whom(authorization), email=None)

    def fake_session(authorization: Annotated[str | None, Header()] = None) -> auth.VerifiedSession:
        uid = whom(authorization)
        claims = {"sub": uid, "amr": [{"method": "password", "timestamp": int(time.time())}]}
        return auth.VerifiedSession(token=f"token-{uid}", claims={**claims, **claims_override.get(uid, {})})

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_gemini] = lambda: ai
    app.dependency_overrides[auth.current_user] = fake_user
    app.dependency_overrides[auth.current_session] = fake_session
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


Respond = Callable[[dict[str, Any]], Any]
