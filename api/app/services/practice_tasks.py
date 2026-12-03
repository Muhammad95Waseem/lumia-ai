"""Coding tasks of the Sandbox: load a standalone or course task, its state, and the key-free view (PRD SBX-1..SBX-27).

`LoadedTask` carries the hidden tests and the reference solution for the server's own use. `task_view` is the only
way a task reaches a client and it never touches those fields. Both are excluded from every repr.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, cast

from pydantic import ValidationError
from supabase import AsyncClient

from app.errors import AppError
from app.judge import HiddenTest
from app.schemas.common import Difficulty, Language
from app.schemas.sandbox import TaskView, VisibleTest
from app.services.authored import AuthoredTest
from app.services.practice_sessions import Session, is_uuid, load_active, load_session, not_found, parse_time

DIFFICULTIES = ("beginner", "intermediate", "advanced")
VISIBLE_COUNT = 3


@dataclass(frozen=True)
class TaskState:
    hint_level: int = 0
    solution_viewed: bool = False
    submissions: int = 0
    first_passed: bool = False
    updated_at: datetime | None = None


@dataclass(frozen=True)
class LoadedTask:
    task_id: str
    source: Literal["standalone", "course"]
    session_id: str | None  # set for a standalone task
    activity_id: str | None  # set for a course task
    title: str
    statement_md: str
    language: Language
    starter_code: str
    difficulty: Difficulty | None
    topic: str | None
    expires_at: datetime | None
    course_id: str | None  # set for a course task: the learning events need it
    last_activity_at: datetime | None  # standalone only: the previous real use of the session
    tests: list[HiddenTest] = field(repr=False)  # visible tests first
    reference_solution: str = field(repr=False)


def _internal() -> AppError:
    return AppError(500, "internal_error", "Something went wrong. Please try again.")


def _difficulty(value: object) -> Difficulty | None:
    return cast(Difficulty, value) if value in DIFFICULTIES else None


def _tests(raw: object, *, visible: bool | None = None) -> list[HiddenTest]:
    """Parse stored tests with the authored model. `visible` forces the flag for course tests, whose list says it."""
    if not isinstance(raw, list):
        raise _internal()
    out: list[HiddenTest] = []
    for item in raw:
        try:
            t = AuthoredTest.model_validate({**item, "visible": visible} if visible is not None else item)
        except (ValidationError, TypeError):
            raise _internal() from None
        out.append(HiddenTest(t.input, t.expected, t.visible, t.compare, t.tolerance))
    return out


def _standalone(session: Session) -> LoadedTask:
    p = session.payload
    tests = _tests(p.get("tests"))
    return LoadedTask(
        task_id=session.id,
        source="standalone",
        session_id=session.id,
        activity_id=None,
        title=str(p["title"]),
        statement_md=str(p["statement_md"]),
        language=cast(Language, p["language"]),
        starter_code=str(p["starter_code"]),
        difficulty=_difficulty(p.get("difficulty")),
        topic=cast("str | None", p.get("topic")),
        expires_at=session.expires_at,
        course_id=None,
        last_activity_at=session.last_activity_at,
        tests=sorted(tests, key=lambda t: not t.visible),
        reference_solution=str(p["reference_solution"]),
    )


async def _rows(db: AsyncClient, table: str, columns: str, **eq: str) -> list[dict[str, Any]]:
    query: Any = db.table(table).select(columns)
    for column, value in eq.items():
        query = query.eq(column, value)
    return cast(list[dict[str, Any]], (await query.execute()).data)


async def _course_task(db: AsyncClient, user_id: str, activity_id: str) -> LoadedTask:
    """A coding activity of one of the caller's courses. Ownership is checked on the definition row (SD7)."""
    defs = await _rows(db, "coding_task_defs", "*", activity_id=activity_id, user_id=user_id)
    if not defs:
        raise not_found()
    titles = await _rows(db, "course_activities", "title,course_id", id=activity_id, user_id=user_id)
    secrets = await _rows(db, "coding_task_secrets", "hidden_tests,reference_solution", activity_id=activity_id)
    if not titles or not secrets:
        raise _internal()
    d, s = defs[0], secrets[0]
    tests = _tests(d.get("visible_tests"), visible=True) + _tests(s.get("hidden_tests"), visible=False)
    return LoadedTask(
        task_id=activity_id,
        source="course",
        session_id=None,
        activity_id=activity_id,
        title=str(titles[0]["title"]),
        statement_md=str(d["statement"]),
        language=cast(Language, d["language"]),
        starter_code=str(d["starter_code"]),
        difficulty=_difficulty(d.get("difficulty")),  # nullable column added by Agent 3 (SD7); absent means None
        topic=None,
        expires_at=None,
        course_id=str(titles[0]["course_id"]) if titles[0].get("course_id") else None,
        last_activity_at=None,
        tests=tests,
        reference_solution=str(s["reference_solution"]),
    )


async def load_task(db: AsyncClient, user_id: str, task_id: str) -> LoadedTask:
    """The caller's live standalone task, or one of their course tasks. Anything else is a plain 404 (EPH-1)."""
    if not is_uuid(task_id):
        raise not_found()
    try:
        session = await load_session(db, user_id, task_id, "task")
    except AppError as exc:
        if exc.code != "not_found" or exc.details:  # a replaced or expired task of the caller's own says so
            raise
        return await _course_task(db, user_id, task_id)
    return _standalone(session)


async def load_active_task(db: AsyncClient, user_id: str) -> LoadedTask:
    """The caller's live standalone task (GET /task/active), or 404."""
    return _standalone(await load_active(db, user_id, "task"))


async def get_state(db: AsyncClient, user_id: str, task: LoadedTask) -> TaskState:
    key = {"session_id": task.session_id} if task.session_id else {"activity_id": cast(str, task.activity_id)}
    columns = "hint_level,solution_viewed,submissions,first_passed,updated_at"
    rows = await _rows(db, "task_state", columns, user_id=user_id, **key)
    if not rows:
        return TaskState()
    r = rows[0]
    stamp = r.get("updated_at")
    return TaskState(
        int(r["hint_level"]),
        bool(r["solution_viewed"]),
        int(r["submissions"]),
        bool(r["first_passed"]),
        parse_time(stamp) if stamp else None,
    )


async def course_task_state(db: AsyncClient, user_id: str, activity_id: str) -> tuple[int, bool]:
    """(hint level used, solution viewed) of a course task. Agent 3 imports this for the activity view (SD7)."""
    if not is_uuid(activity_id):
        return 0, False
    rows = await _rows(db, "task_state", "hint_level,solution_viewed", user_id=user_id, activity_id=activity_id)
    return (int(rows[0]["hint_level"]), bool(rows[0]["solution_viewed"])) if rows else (0, False)


def task_view(task: LoadedTask, state: TaskState) -> TaskView:
    """What the browser may see: three visible tests, never a hidden test or the reference solution."""
    visible = [t for t in task.tests if t.visible][:VISIBLE_COUNT]
    return TaskView(
        id=task.task_id,
        source=task.source,
        title=task.title,
        statement_md=task.statement_md,
        language=task.language,
        supported_languages=[task.language],
        starter_code=task.starter_code,
        visible_tests=[VisibleTest(index=i, input=t.input, expected=t.expected) for i, t in enumerate(visible)],
        difficulty=task.difficulty,
        hint_level=state.hint_level,
        solution_viewed=state.solution_viewed,
        submissions=state.submissions,
        expires_at=task.expires_at,
    )
