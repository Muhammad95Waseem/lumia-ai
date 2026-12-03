"""Loading standalone and course tasks, their state, and the key-free view (PRD SBX-1, SBX-4, SBX-7, EPH-1; SD7)."""

from datetime import UTC, datetime, timedelta

import pytest

from app.errors import AppError
from app.services import practice_tasks as pt
from tests.practice.conftest import PracticeDB

USER = "00000000-0000-0000-0000-0000000000a1"
OTHER = "00000000-0000-0000-0000-0000000000b2"
SESSION = "11111111-1111-1111-1111-111111111111"
ACT = "e0000000-0000-0000-0000-000000000001"
COURSE = "c0000000-0000-0000-0000-000000000001"
SECRETS = ("HIDDEN-IN-1", "HIDDEN-OUT-1", "HIDDEN-IN-2", "REF-SECRET")


def make_test(stdin: str, expected: str, visible: bool) -> dict:
    return {"input": stdin, "expected": expected, "visible": visible, "compare": "exact", "tolerance": None}


def standalone_row(*, status="active", user=USER, tests=None, expires_in=3600) -> dict:
    now = datetime.now(UTC)
    tests = (
        tests
        if tests is not None
        else [
            make_test("HIDDEN-IN-1", "HIDDEN-OUT-1", False),
            make_test("1", "2", True),
            make_test("2", "4", True),
            make_test("3", "6", True),
            make_test("HIDDEN-IN-2", "x", False),
        ]
    )
    payload = {
        "title": "Double",
        "statement_md": "Print twice.",
        "language": "python",
        "starter_code": "n = int(input())\n",
        "tests": tests,
        "reference_solution": "REF-SECRET",
        "topic": "io",
        "difficulty": "beginner",
    }
    return {
        "id": SESSION,
        "user_id": user,
        "kind": "task",
        "status": status,
        "payload": payload,
        "expires_at": (now + timedelta(seconds=expires_in)).isoformat(),
        "created_at": now.isoformat(),
        "last_activity_at": now.isoformat(),
    }


def course_tables(*, user=USER, difficulty=True, secrets=True) -> dict:
    defs = {
        "activity_id": ACT,
        "user_id": user,
        "language": "java",
        "statement": "Course statement",
        "starter_code": "class Main {}",
        "visible_tests": [
            {k: v for k, v in make_test(str(i), str(i * 2), True).items() if k != "visible"} for i in (1, 2, 3)
        ],
    }
    if difficulty:
        defs["difficulty"] = "advanced"
    return {
        "ephemeral_sessions": [],
        "coding_task_defs": [defs],
        "course_activities": [{"id": ACT, "user_id": USER, "title": "Course task", "course_id": COURSE}],
        "coding_task_secrets": [
            {
                "activity_id": ACT,
                "hidden_tests": [
                    {k: v for k, v in make_test(t, t, False).items() if k != "visible"}
                    for t in ("HIDDEN-IN-1", "HIDDEN-IN-2")
                ],
                "reference_solution": "REF-SECRET",
            }
        ]
        if secrets
        else [],
    }


async def test_a_standalone_task_has_its_visible_tests_first():
    task = await pt.load_task(PracticeDB(tables={"ephemeral_sessions": [standalone_row()]}), USER, SESSION)
    assert (
        task.source == "standalone"
        and task.task_id == SESSION
        and task.session_id == SESSION
        and task.activity_id is None
    )
    assert [t.visible for t in task.tests] == [True, True, True, False, False]
    assert (
        task.language == "python"
        and task.difficulty == "beginner"
        and task.topic == "io"
        and task.expires_at is not None
    )
    assert task.course_id is None and task.last_activity_at is not None


async def test_the_task_view_has_three_visible_tests_and_no_secret():
    db = PracticeDB(tables={"ephemeral_sessions": [standalone_row()]})
    task = await pt.load_task(db, USER, SESSION)
    view = pt.task_view(task, pt.TaskState(hint_level=2, solution_viewed=True, submissions=4))
    assert [(v.index, v.input, v.expected) for v in view.visible_tests] == [(0, "1", "2"), (1, "2", "4"), (2, "3", "6")]
    assert (view.hint_level, view.solution_viewed, view.submissions) == (2, True, 4)
    assert (view.id, view.source, view.language, view.supported_languages) == (
        SESSION,
        "standalone",
        "python",
        ["python"],
    )
    dumped = view.model_dump_json()
    assert not any(secret in dumped for secret in SECRETS) and "reference" not in dumped and "hidden" not in dumped


async def test_a_loaded_task_never_shows_secrets_in_a_repr():
    task = await pt.load_task(PracticeDB(tables={"ephemeral_sessions": [standalone_row()]}), USER, SESSION)
    assert not any(secret in repr(task) for secret in SECRETS)


async def test_another_users_task_and_an_unknown_id_are_the_same_plain_404():
    db = PracticeDB(tables={"ephemeral_sessions": [standalone_row(user=OTHER)], "coding_task_defs": []})
    for task_id in (SESSION, "99999999-9999-9999-9999-999999999999"):
        with pytest.raises(AppError) as e:
            await pt.load_task(db, USER, task_id)
        assert (e.value.status, e.value.code, e.value.details) == (404, "not_found", {})


async def test_an_id_that_is_not_a_uuid_is_a_404_without_a_query():
    db = PracticeDB()
    with pytest.raises(AppError) as e:
        await pt.load_task(db, USER, "not-a-uuid")
    assert e.value.status == 404 and db.calls == []


async def test_the_callers_replaced_task_says_so_and_never_falls_back_to_a_course_task():
    tables = course_tables()
    tables["ephemeral_sessions"] = [standalone_row(status="replaced")]
    db = PracticeDB(tables=tables)
    with pytest.raises(AppError) as e:
        await pt.load_task(db, USER, SESSION)
    assert e.value.details == {"reason": "replaced"}
    assert not [c for c, _ in db.calls if c.startswith("coding_task_defs")]


async def test_a_course_task_comes_from_the_definition_and_the_secrets_table():
    task = await pt.load_task(PracticeDB(tables=course_tables()), USER, ACT)
    assert (task.source, task.task_id, task.session_id, task.activity_id) == ("course", ACT, None, ACT)
    assert task.course_id == COURSE and task.last_activity_at is None
    assert (task.title, task.statement_md, task.language, task.difficulty, task.expires_at) == (
        "Course task",
        "Course statement",
        "java",
        "advanced",
        None,
    )
    assert [t.visible for t in task.tests] == [True, True, True, False, False]  # the list decides, not a stored flag
    assert [t.input for t in task.tests] == ["1", "2", "3", "HIDDEN-IN-1", "HIDDEN-IN-2"]
    view = pt.task_view(task, pt.TaskState())
    assert view.source == "course" and view.id == ACT and view.expires_at is None
    assert not any(secret in view.model_dump_json() for secret in SECRETS)


async def test_a_course_task_without_a_difficulty_column_has_none():
    task = await pt.load_task(PracticeDB(tables=course_tables(difficulty=False)), USER, ACT)
    assert task.difficulty is None and pt.task_view(task, pt.TaskState()).difficulty is None


async def test_another_users_course_task_is_a_404():
    with pytest.raises(AppError) as e:
        await pt.load_task(PracticeDB(tables=course_tables(user=OTHER)), USER, ACT)
    assert (e.value.status, e.value.details) == (404, {})


async def test_missing_secrets_or_malformed_tests_are_an_internal_error_not_a_leak():
    with pytest.raises(AppError) as e:
        await pt.load_task(PracticeDB(tables=course_tables(secrets=False)), USER, ACT)
    assert e.value.status == 500
    broken = PracticeDB(tables={"ephemeral_sessions": [standalone_row(tests=[{"input": "1"}])]})
    with pytest.raises(AppError) as e2:
        await pt.load_task(broken, USER, SESSION)
    assert e2.value.status == 500


async def test_task_state_defaults_and_reads_the_row():
    db = PracticeDB(tables={"ephemeral_sessions": [standalone_row()]})
    task = await pt.load_task(db, USER, SESSION)
    assert await pt.get_state(db, USER, task) == pt.TaskState(0, False, 0, False)
    db.tables["task_state"] = [
        {
            "user_id": USER,
            "session_id": SESSION,
            "hint_level": 3,
            "solution_viewed": True,
            "submissions": 2,
            "first_passed": True,
        }
    ]
    assert await pt.get_state(db, USER, task) == pt.TaskState(3, True, 2, True, None)
    db.tables["task_state"][0]["updated_at"] = "2026-11-28T10:00:00+00:00"
    assert (await pt.get_state(db, USER, task)).updated_at.year == 2026
    db.tables["task_state"][0]["user_id"] = OTHER
    assert await pt.get_state(db, USER, task) == pt.TaskState()


async def test_course_task_state_for_agent_3():
    db = PracticeDB(
        tables={"task_state": [{"user_id": USER, "activity_id": ACT, "hint_level": 4, "solution_viewed": False}]}
    )
    assert await pt.course_task_state(db, USER, ACT) == (4, False)
    assert await pt.course_task_state(db, OTHER, ACT) == (0, False)  # another user's state is never read
    assert await pt.course_task_state(PracticeDB(), USER, "nope") == (0, False)
    assert await pt.course_task_state(PracticeDB(), USER, ACT) == (0, False)
