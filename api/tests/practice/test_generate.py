"""generate_quiz / generate_task: author, then replace the active session once; nothing is persisted on failure."""

import pytest

from app.errors import AppError
from app.services import practice
from app.services.authored import AuthoredQuestion, AuthoredQuiz, AuthoredTask, AuthoredTest
from tests.practice.conftest import PracticeDB

USER = "user-1"
CHAT = "chat-session-1"


def quiz() -> AuthoredQuiz:
    def q(n: int, difficulty: str) -> AuthoredQuestion:
        return AuthoredQuestion.model_validate(
            {
                "prompt": f"Question {n}?",
                "options": ["a", "b", "c", "d"],
                "correct_index": n % 4,
                "explanation": f"Because {n}.",
                "topic": "loops",
                "qtype": "recall",
                "difficulty": difficulty,
            }
        )

    return AuthoredQuiz(title="Loops", questions=[q(1, "beginner"), q(2, "advanced"), q(3, "advanced")])


def task() -> AuthoredTask:
    tests = [AuthoredTest(input=str(i), expected=str(i * 2), visible=i < 4) for i in range(1, 6)]
    return AuthoredTask.model_validate(
        {
            "title": "Double",
            "statement_md": "Print twice.",
            "language": "python",
            "starter_code": "n = 1\n",
            "tests": [t.model_dump() for t in tests],
            "reference_solution": "print(2)\n",
            "topic": "io",
            "difficulty": "beginner",
        }
    )


async def test_generate_quiz_replaces_the_session_with_the_server_side_payload(monkeypatch):
    async def fake_author(db, cfg, ai, user_id, **kw):
        assert kw == {"topic": "loops", "context": "ctx", "count": 3, "difficulty": None}
        return quiz()

    monkeypatch.setattr(practice, "author_quiz", fake_author)
    db = PracticeDB({"replace_ephemeral_session": "sess-1"})
    ref = await practice.generate_quiz(
        db, object(), object(), USER, topic="loops", context="ctx", count=3, difficulty=None, source_session_id=CHAT
    )
    assert (ref.ref_id, ref.kind, ref.title) == ("sess-1", "quiz", "Loops")
    assert ref.summary == {"question_count": 3, "difficulty": "advanced", "topic": "loops"}
    (params,) = db.called("replace_ephemeral_session")
    assert (params["p_user"], params["p_kind"], params["p_ttl_seconds"]) == (USER, "quiz", 86400)
    payload = params["p_payload"]
    assert payload["source_session_id"] == CHAT and payload["title"] == "Loops" and payload["topic"] == "loops"
    assert [q["id"] for q in payload["questions"]] == ["q1", "q2", "q3"]
    assert payload["questions"][1]["correct_index"] == 2 and payload["questions"][1]["explanation"] == "Because 2."
    assert "submitted" not in payload and payload["started_at"]
    assert [c for c, _ in db.calls] == ["replace_ephemeral_session"]  # no other write, no chat_resources row


async def test_a_requested_difficulty_wins_in_the_summary(monkeypatch):
    async def fake_author(db, cfg, ai, user_id, **kw):
        return quiz()

    monkeypatch.setattr(practice, "author_quiz", fake_author)
    db = PracticeDB({"replace_ephemeral_session": "s"})
    ref = await practice.generate_quiz(
        db, object(), object(), USER, topic="t", context="", count=3, difficulty="beginner", source_session_id=CHAT
    )
    assert ref.summary["difficulty"] == "beginner"


async def test_generate_task_stores_tests_and_reference_on_the_server_only(monkeypatch):
    async def fake_author(db, cfg, ai, user_id, **kw):
        assert kw == {"topic": "io", "context": "", "language": "python", "difficulty": None}
        return task()

    monkeypatch.setattr(practice, "author_task", fake_author)
    db = PracticeDB({"replace_ephemeral_session": "sess-2"})
    ref = await practice.generate_task(
        db, object(), object(), USER, topic="io", context="", language="python", difficulty=None, source_session_id=CHAT
    )
    assert (ref.ref_id, ref.kind, ref.title) == ("sess-2", "task", "Double")
    assert ref.summary == {"language": "python", "difficulty": "beginner", "topic": "io"}
    assert "reference" not in str(ref.model_dump()) and "print(2)" not in str(ref.model_dump())
    (params,) = db.called("replace_ephemeral_session")
    payload = params["p_payload"]
    assert (
        params["p_kind"] == "task"
        and payload["source_session_id"] == CHAT
        and payload["reference_solution"] == "print(2)\n"
    )
    assert len(payload["tests"]) == 5 and sum(t["visible"] for t in payload["tests"]) == 3
    assert set(payload["tests"][0]) == {"input", "expected", "visible", "compare", "tolerance"}


async def test_a_failed_authoring_keeps_the_previous_session(monkeypatch):
    async def failing(db, cfg, ai, user_id, **kw):
        raise AppError(502, "ai_invalid_output", "no")

    monkeypatch.setattr(practice, "author_quiz", failing)
    monkeypatch.setattr(practice, "author_task", failing)
    db = PracticeDB({"replace_ephemeral_session": "never"})
    with pytest.raises(AppError):
        await practice.generate_quiz(
            db, object(), object(), USER, topic="t", context="", count=3, difficulty=None, source_session_id=CHAT
        )
    with pytest.raises(AppError):
        await practice.generate_task(
            db, object(), object(), USER, topic="t", context="", language=None, difficulty=None, source_session_id=CHAT
        )
    assert db.calls == []  # the replacement function was never called, so the old session is untouched (SBX-12)
