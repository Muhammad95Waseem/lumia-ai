"""Shared fixtures-as-functions for the handler tests: sessions, harness results, fake sandbox and events."""

from __future__ import annotations

import types
from datetime import UTC, datetime, timedelta
from typing import Any

from tests.practice.conftest import PracticeDB

USER = "00000000-0000-0000-0000-0000000000a1"
OTHER = "00000000-0000-0000-0000-0000000000b2"
SESSION = "11111111-1111-1111-1111-111111111111"
QUIZ = "22222222-2222-2222-2222-222222222222"
ACT = "e0000000-0000-0000-0000-000000000001"
COURSE = "c0000000-0000-0000-0000-000000000001"
KEY = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
KEY2 = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
SOURCE = "print(int(input()) * 2)\n"
SECRETS = ("HIDDEN-IN-1", "HIDDEN-OUT-1", "HIDDEN-IN-2", "HIDDEN-OUT-2", "REF-SECRET", "SECRET-EXPLANATION")
GOOD = ["2", "4", "6", "HIDDEN-OUT-1", "HIDDEN-OUT-2"]  # the expected outputs, visible tests first


def make_test(stdin: str, expected: str, visible: bool) -> dict[str, Any]:
    return {"input": stdin, "expected": expected, "visible": visible, "compare": "exact", "tolerance": None}


def tests_payload() -> list[dict[str, Any]]:
    return [
        make_test("1", "2", True),
        make_test("2", "4", True),
        make_test("3", "6", True),
        make_test("HIDDEN-IN-1", "HIDDEN-OUT-1", False),
        make_test("HIDDEN-IN-2", "HIDDEN-OUT-2", False),
    ]


def ago(seconds: int) -> str:
    return (datetime.now(UTC) - timedelta(seconds=seconds)).isoformat()


def task_row(*, user: str = USER, status: str = "active", idle: int = 600, expires_in: int = 3600) -> dict[str, Any]:
    now = datetime.now(UTC)
    return {
        "id": SESSION,
        "user_id": user,
        "kind": "task",
        "status": status,
        "payload": {
            "title": "Double",
            "statement_md": "Print twice the number.",
            "language": "python",
            "starter_code": "n = int(input())\n",
            "tests": tests_payload(),
            "reference_solution": "REF-SECRET\nprint(int(input()) * 2)\n",
            "topic": "io",
            "difficulty": "beginner",
            "source_session_id": "chat-1",
        },
        "expires_at": (now + timedelta(seconds=expires_in)).isoformat(),
        "created_at": ago(3600),
        "last_activity_at": ago(idle),
    }


def quiz_row(*, user: str = USER, status: str = "active", submitted: dict[str, Any] | None = None) -> dict[str, Any]:
    questions = [
        {
            "id": f"q{i}",
            "prompt": f"Question {i}?",
            "options": ["a0", "b1", "c2", "d3"],
            "correct_index": i % 4,
            "explanation": f"SECRET-EXPLANATION-{i}",
            "topic": "loops" if i < 3 else "recursion",
            "qtype": "recall" if i % 2 else "application",
            "difficulty": "beginner" if i < 3 else "advanced",
        }
        for i in range(1, 5)
    ]
    payload: dict[str, Any] = {
        "title": "Mixed quiz",
        "topic": "loops",
        "difficulty": None,
        "source_session_id": "chat-1",
        "started_at": ago(300),
        "questions": questions,
    }
    if submitted is not None:
        payload["submitted"] = submitted
    return {
        "id": QUIZ,
        "user_id": user,
        "kind": "quiz",
        "status": status,
        "payload": payload,
        "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        "created_at": ago(300),
        "last_activity_at": ago(10),
    }


def course_tables() -> dict[str, list[dict[str, Any]]]:
    visible = [{k: v for k, v in t.items() if k != "visible"} for t in tests_payload()[:3]]
    hidden = [{k: v for k, v in t.items() if k != "visible"} for t in tests_payload()[3:]]
    return {
        "coding_task_defs": [
            {
                "activity_id": ACT,
                "user_id": USER,
                "language": "python",
                "statement": "Course statement",
                "starter_code": "n = 1\n",
                "visible_tests": visible,
                "difficulty": None,
            }
        ],
        "course_activities": [{"id": ACT, "user_id": USER, "title": "Course task", "course_id": COURSE}],
        "coding_task_secrets": [{"activity_id": ACT, "hidden_tests": hidden, "reference_solution": "REF-SECRET\n"}],
    }


def harness(outputs: list[str], *, status: str = "ok", stderr: str = "") -> dict[str, Any]:
    return {
        "compile": {"ok": True, "output": ""},
        "results": [{"status": status, "stdout": o, "stderr": stderr, "time_ms": 4} for o in outputs],
    }


class FakeSandbox:
    """Queued harness results (or exceptions); every call is recorded."""

    def __init__(self, *outcomes: Any) -> None:
        self.outcomes = list(outcomes)
        self.calls: list[dict[str, Any]] = []

    async def run_tests(self, db: Any, cfg: Any, user_id: str, *, language: str, source: str, inputs: list[str]) -> Any:
        self.calls.append({"user_id": user_id, "language": language, "source": source, "inputs": inputs})
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


class FakeEvents:
    """Stands in for `events.record`; returns the configured points per event type."""

    def __init__(self, points: dict[str, int] | None = None) -> None:
        self.points = points or {}
        self.calls: list[dict[str, Any]] = []

    async def record(self, db: Any, user_id: str, *, type: str, **kw: Any) -> Any:
        self.calls.append({"user_id": user_id, "type": type, **kw})
        return types.SimpleNamespace(event_id=f"ev-{len(self.calls)}", created=True, points=self.points.get(type, 0))

    def of(self, type: str) -> list[dict[str, Any]]:
        return [c for c in self.calls if c["type"] == type]


def new_db(
    tables: dict[str, list[dict[str, Any]]] | None = None, *, quota_full: str | None = None, race: bool = False
) -> PracticeDB:
    """A database whose SQL functions behave like migration 0041 closely enough for handler tests."""
    db = PracticeDB(tables=tables or {})

    def record_code(p: dict[str, Any]) -> dict[str, Any]:
        if p["p_number"] != _submissions(db, p) + 1:
            raise RuntimeError("number_conflict")
        row = {
            "id": p["p_attempt"],
            "user_id": p["p_user"],
            "session_id": p["p_session"],
            "activity_id": p["p_activity"],
            "number": p["p_number"],
            "language": p["p_language"],
            "source": p["p_source"],
            "idempotency_key": p["p_idempotency_key"],
            "request_hash": p["p_request_hash"],
            "result": p["p_result"],
        }
        if race:
            return {
                "created": False,
                "attempt_id": "other",
                "request_hash": p["p_request_hash"],
                "result": p["p_result"],
            }
        db.tables.setdefault("code_submissions", []).append(row)
        _bump_state(db, p)
        return {
            "created": True,
            "attempt_id": p["p_attempt"],
            "request_hash": p["p_request_hash"],
            "result": p["p_result"],
        }

    def record_quiz(p: dict[str, Any]) -> dict[str, Any]:
        if race:
            return {"created": False, "submitted": p["p_submitted"]}
        for row in db.tables.get("ephemeral_sessions", []):
            if row["id"] == p["p_session"]:
                row["payload"]["submitted"] = p["p_submitted"]  # what the SQL function stores in the session
        return {"created": True, "submitted": p["p_submitted"]}

    def state_row(p: dict[str, Any]) -> dict[str, Any]:
        key = ("session_id", p["p_session"]) if p["p_session"] else ("activity_id", p["p_activity"])
        rows = db.tables.setdefault("task_state", [])
        found = next((r for r in rows if r["user_id"] == p["p_user"] and r.get(key[0]) == key[1]), None)
        if found is None:
            found = {
                "user_id": p["p_user"],
                key[0]: key[1],
                "hint_level": 0,
                "solution_viewed": False,
                "submissions": 0,
                "first_passed": False,
            }
            rows.append(found)
        return found

    def hint(p: dict[str, Any]) -> int:
        row = state_row(p)
        if p["p_level"] > row["hint_level"] + 1:
            raise RuntimeError("hint_skip")
        row["hint_level"] = max(row["hint_level"], p["p_level"])
        return int(row["hint_level"])

    def solution(p: dict[str, Any]) -> None:
        state_row(p)["solution_viewed"] = True

    db.rpcs.update(
        {
            "consume_quotas": quota_full,
            "refund_quota": None,
            "record_code_submission": record_code,
            "record_standalone_attempt": record_quiz,
            "advance_hint_level": hint,
            "mark_solution_viewed": solution,
        }
    )
    return db


def _bump_state(db: PracticeDB, p: dict[str, Any]) -> None:
    """What the SQL function does to `task_state`: count the submission and remember a first pass."""
    key = ("session_id", p["p_session"]) if p["p_session"] else ("activity_id", p["p_activity"])
    rows = db.tables.setdefault("task_state", [])
    row = next((r for r in rows if r["user_id"] == p["p_user"] and r.get(key[0]) == key[1]), None)
    if row is None:
        row = {
            "user_id": p["p_user"],
            key[0]: key[1],
            "hint_level": 0,
            "solution_viewed": False,
            "submissions": 0,
            "first_passed": False,
        }
        rows.append(row)
    row["submissions"] = p["p_number"]
    row["first_passed"] = row["first_passed"] or p["p_passed"]


def _submissions(db: PracticeDB, p: dict[str, Any]) -> int:
    key = ("session_id", p["p_session"]) if p["p_session"] else ("activity_id", p["p_activity"])
    return sum(1 for r in db.tables.get("code_submissions", []) if r.get(key[0]) == key[1])


CFG = types.SimpleNamespace(gemini_daily_ceiling=1000, sandbox_snapshot_id="snap", sandbox_max_concurrent=2)


class FakeStreamAi:
    """`generate_json` replies and `stream_text` chunks, in order. An Exception in a list is raised at that point."""

    def __init__(self, hints: list[Any] | None = None, chunks: list[Any] | None = None) -> None:
        self.hints = list(hints or [])
        self.chunks = list(chunks or [])
        self.json_calls: list[dict[str, Any]] = []
        self.stream_calls: list[dict[str, Any]] = []

    async def generate_json(self, schema: Any, *, system: str, prompt: str, max_output_tokens: int = 4096) -> Any:
        self.json_calls.append(
            {"schema": schema, "system": system, "prompt": prompt, "max_output_tokens": max_output_tokens}
        )
        reply = self.hints.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def stream_text(self, *, system: str, contents: list[Any], max_output_tokens: int = 1024) -> Any:
        self.stream_calls.append({"system": system, "contents": contents, "max_output_tokens": max_output_tokens})
        for chunk in self.chunks:
            if isinstance(chunk, Exception):
                raise chunk
            yield chunk


def parse_sse(text: str) -> tuple[str, dict[str, Any]]:
    import json

    lines = text.strip().split("\n")
    return lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: "))
