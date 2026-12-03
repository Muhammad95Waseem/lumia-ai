"""Test doubles for the course tests: the SQL functions of migrations 0031-0032 mirrored in simplified Python (the SQL
itself is tested in supabase/tests/0030_services_tests.sql), plus fake jobs, events, judge and the Agent 4 authoring."""

from __future__ import annotations

import asyncio
import sys
import types
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from postgrest.exceptions import APIError

from app.errors import AppError
from tests.services.fakes import FakeDB

UID = "11111111-1111-1111-1111-111111111111"
OTHER = "99999999-9999-9999-9999-999999999999"


def db_error(message: str) -> APIError:
    """What supabase-py raises for `raise exception '<message>' using errcode = 'P0001'`."""
    return APIError({"message": message, "code": "P0001", "details": None, "hint": None})


class CourseDB(FakeDB):
    def __init__(self, trace: list[str] | None = None) -> None:
        super().__init__(
            {
                k: []
                for k in (
                    "courses",
                    "course_modules",
                    "course_activities",
                    "reading_contents",
                    "coding_task_defs",
                    "coding_task_secrets",
                    "quiz_questions",
                    "quiz_question_keys",
                    "activity_completions",
                    "activity_drafts",
                    "assessment_attempts",
                    "learning_events",
                    "course_outline_cache",
                    "course_progress",
                    "slots",
                )
            },
            trace,
        )
        self.n = 0
        self.defaults["course_outline_cache"] = dict
        for name in (
            "create_course_for_generation",
            "restart_course_generation",
            "course_structure_json",
            "save_course_outline",
            "save_course_module",
            "save_course_activity",
            "finish_course",
            "fail_course",
            "acquire_slot",
            "release_slot",
            "course_quiz_keys",
            "delete_course",
            "save_course_quiz_attempt",
        ):
            self.responses[name] = getattr(self, "_" + name)

    def _id(self, _prefix: str = "") -> str:
        self.n += 1
        return str(UUID(int=self.n))  # ids are UUIDs, as in the database

    def rows(self, table: str, **match: Any) -> list[dict[str, Any]]:
        return [r for r in self.tables[table] if all(r.get(k) == v for k, v in match.items())]

    def course(self, course_id: str) -> dict[str, Any]:
        return self.rows("courses", id=course_id)[0]

    def acts(self, course_id: str) -> list[dict[str, Any]]:
        return sorted(self.rows("course_activities", course_id=course_id), key=lambda a: a["position"])

    # -- creation, limits, one at a time
    def _create_course_for_generation(self, p: dict[str, Any]) -> str:
        mine = self.rows("courses", user_id=p["p_user"])
        if any(c["generation_state"] in ("queued", "generating") for c in mine):
            raise db_error("job_in_progress")
        if len(mine) >= p["p_max_stored"]:
            raise db_error("courses_stored")
        if (
            len(
                [
                    r
                    for r in self.tables["course_progress"]
                    if r["user_id"] == p["p_user"] and r["status"] == "in_progress"
                ]
            )
            >= p["p_max_in_progress"]
        ):
            raise db_error("courses_in_progress")
        c = {
            "id": self._id("course"),
            "user_id": p["p_user"],
            "title": p["p_title"][:200],
            "description": "",
            "objectives": [],
            "topic_key": p["p_topic_key"],
            "level_key": p["p_level_key"],
            "source_session_id": p["p_source_session"],
            "generation_state": "queued",
            "job_id": None,
            "required_count": 0,
            "modules_total": 0,
            "modules_ready": 0,
            "percent_complete": 0,
            "error_code": None,
        }
        self.tables["courses"].append(c)
        return str(c["id"])

    def _restart_course_generation(self, p: dict[str, Any]) -> None:
        rows = self.rows("courses", id=p["p_course"], user_id=p["p_user"])
        if not rows:
            raise db_error("course_not_found")
        if rows[0]["generation_state"] != "failed":
            raise db_error("course_not_failed")
        if any(
            c["id"] != p["p_course"] and c["generation_state"] in ("queued", "generating")
            for c in self.rows("courses", user_id=p["p_user"])
        ):
            raise db_error("job_in_progress")
        rows[0].update(generation_state="queued", error_code=None, job_id=p["p_job"])

    # -- the outline
    def _course_structure_json(self, p: dict[str, Any]) -> dict[str, Any]:
        mods = sorted(self.rows("course_modules", course_id=p["p_course"]), key=lambda m: m["position"])
        return {
            "modules": [
                {
                    "module_id": m["id"],
                    "position": m["position"],
                    "title": m["title"],
                    "activities": [
                        {"activity_id": a["id"], "type": a["type"], "ready": a["content_state"] == "ready"}
                        for a in sorted(self.rows("course_activities", module_id=m["id"]), key=lambda a: a["position"])
                    ],
                }
                for m in mods
            ]
        }

    def _save_course_outline(self, p: dict[str, Any]) -> dict[str, Any]:
        c = self.rows("courses", id=p["p_course"], user_id=p["p_user"])
        if not c:
            raise db_error("course_not_found")
        if self.rows("course_modules", course_id=p["p_course"]):
            return {**self._course_structure_json(p), "created": False}
        mods = p["p_modules"]
        acts = [a for m in mods for a in m["activities"]]
        if (
            not 1 <= len(mods) <= 5
            or not 1 <= len(acts) <= 15
            or sum(a["type"] == "coding" for a in acts) > 3
            or sum(a["type"] == "quiz" for a in acts) > 5
            or not any(a.get("required", True) for a in acts)
        ):
            raise db_error("outline_invalid")
        pos = 0
        for i, m in enumerate(mods, start=1):
            mid = self._id("module")
            self.tables["course_modules"].append(
                {"id": mid, "course_id": p["p_course"], "user_id": p["p_user"], "position": i, "title": m["title"]}
            )
            for a in m["activities"]:
                pos += 1
                cfg = {
                    "quiz": {k: a["config"].get(k) for k in ("pass_threshold", "question_count")},
                    "coding": {"language": a["config"].get("language")},
                }.get(a["type"], {"estimated_minutes": a["config"].get("estimated_minutes")})
                self.tables["course_activities"].append(
                    {
                        "id": self._id("act"),
                        "course_id": p["p_course"],
                        "user_id": p["p_user"],
                        "module_id": mid,
                        "position": pos,
                        "type": a["type"],
                        "title": a["title"],
                        "required": a.get("required", True),
                        "config": cfg,
                        "content_state": "pending",
                    }
                )
        c[0].update(
            title=p["p_title"],
            description=p["p_description"],
            objectives=p["p_objectives"],
            required_count=sum(bool(a.get("required", True)) for a in acts),
            modules_total=len(mods),
            modules_ready=0,
            generation_state="generating",
            error_code=None,
        )
        return {**self._course_structure_json(p), "created": True}

    def _refresh(self, course_id: str) -> None:
        mods = self.rows("course_modules", course_id=course_id)
        self.course(course_id)["modules_ready"] = sum(
            1
            for m in mods
            if not any(a["content_state"] == "pending" for a in self.rows("course_activities", module_id=m["id"]))
        )

    def _save_course_module(self, p: dict[str, Any]) -> dict[str, Any]:
        n = 0
        for r in p["p_readings"]:
            a = self.rows("course_activities", id=r["activity_id"], module_id=p["p_module"], type="reading")
            if not a:
                raise db_error("activity_not_found")
            if not self.rows("reading_contents", activity_id=a[0]["id"]):
                self.tables["reading_contents"].append(
                    {"activity_id": a[0]["id"], "user_id": p["p_user"], "content": r["content"]}
                )
            a[0]["content_state"] = "ready"
            n += 1
        self._refresh(p["p_course"])
        return {"saved": n}

    def _save_course_activity(self, p: dict[str, Any]) -> dict[str, Any]:
        a = self.rows("course_activities", id=p["p_activity"], course_id=p["p_course"], user_id=p["p_user"])
        if not a or a[0]["type"] == "reading":
            raise db_error("activity_not_found")
        act = a[0]
        if (act["type"] == "coding" and p["p_coding"] is None) or (act["type"] == "quiz" and p["p_quiz"] is None):
            raise db_error("activity_payload_mismatch")
        if act["content_state"] == "ready":
            return {"created": False}
        if act["type"] == "coding":
            c = p["p_coding"]
            if len(c["hidden_tests"]) < 2:
                raise db_error("task_invalid")
            self.tables["coding_task_defs"].append(
                {
                    "activity_id": act["id"],
                    "user_id": p["p_user"],
                    "language": c["language"],
                    "statement": c["statement"],
                    "starter_code": c["starter_code"],
                    "visible_tests": c["visible_tests"],
                    "difficulty": c["difficulty"],
                }
            )
            self.tables["coding_task_secrets"].append(
                {
                    "activity_id": act["id"],
                    "hidden_tests": c["hidden_tests"],
                    "reference_solution": c["reference_solution"],
                }
            )
        else:
            for i, q in enumerate(p["p_quiz"]["questions"], start=1):
                qid = self._id("question")
                self.tables["quiz_questions"].append(
                    {
                        "id": qid,
                        "activity_id": act["id"],
                        "user_id": p["p_user"],
                        "position": i,
                        "question": q["prompt"],
                        "options": q["options"],
                        "topic": q["topic"],
                        "qtype": q["qtype"],
                        "difficulty": q["difficulty"],
                    }
                )
                self.tables["quiz_question_keys"].append(
                    {"question_id": qid, "correct_option": q["correct_index"], "explanation": q["explanation"]}
                )
        act["content_state"] = "ready"
        self._refresh(p["p_course"])
        return {"created": True}

    def _finish_course(self, p: dict[str, Any]) -> dict[str, Any]:
        if not self.rows("courses", id=p["p_course"], user_id=p["p_user"]):
            raise db_error("course_not_found")
        if any(a["content_state"] == "pending" for a in self.acts(p["p_course"])):
            raise db_error("course_incomplete")
        self._refresh(p["p_course"])
        self.course(p["p_course"]).update(generation_state="ready", error_code=None)
        return {"course_id": p["p_course"], "state": "ready"}

    def _fail_course(self, p: dict[str, Any]) -> bool:
        c = self.rows("courses", id=p["p_course"], user_id=p["p_user"])
        if c and c[0]["generation_state"] in ("queued", "generating"):
            c[0].update(generation_state="failed", error_code=p["p_error"])
            return True
        return False

    def _delete_course(self, p: dict[str, Any]) -> bool:
        found = bool(self.rows("courses", id=p["p_course"], user_id=p["p_user"]))
        if found:
            self.tables["courses"] = [c for c in self.tables["courses"] if c["id"] != p["p_course"]]
        return found

    def _save_course_quiz_attempt(self, p: dict[str, Any]) -> dict[str, Any]:
        prior = self.rows("assessment_attempts", user_id=p["p_user"], idempotency_key=p["p_key"])
        if prior:
            a, made = prior[0], False
            if a["activity_id"] != p["p_activity"]:
                raise db_error("idempotency_conflict")
        else:
            a, made = (
                {
                    "id": self._id("attempt"),
                    "user_id": p["p_user"],
                    "idempotency_key": p["p_key"],
                    "activity_id": p["p_activity"],
                    "kind": "quiz",
                    "source": "course",
                    "total": p["p_total"],
                    "correct": p["p_correct"],
                    "score": p["p_score"],
                    "responses": p["p_responses"],
                },
                True,
            )
            self.tables["assessment_attempts"].append(a)
        return {
            "attempt_id": a["id"],
            "created": made,
            "responses": a["responses"],
            "total": a["total"],
            "correct": a["correct"],
            "score": a["score"],
        }

    # -- slots and quiz keys
    def _acquire_slot(self, p: dict[str, Any]) -> str:
        held = self.tables["slots"]
        if any(s["owner"] == p["p_owner"] for s in held):
            return "owner_busy"
        if len(held) >= p["p_max_total"]:
            return "busy"
        slot = self._id("slot")
        held.append({"slot": slot, "owner": p["p_owner"]})
        return slot

    def _release_slot(self, p: dict[str, Any]) -> None:
        self.tables["slots"] = [s for s in self.tables["slots"] if s["slot"] != p["p_slot"]]

    def _course_quiz_keys(self, p: dict[str, Any]) -> list[dict[str, Any]]:
        out = []
        for q in sorted(
            self.rows("quiz_questions", activity_id=p["p_activity"], user_id=p["p_user"]), key=lambda q: q["position"]
        ):
            k = self.rows("quiz_question_keys", question_id=q["id"])[0]
            out.append(
                {
                    "question_id": q["id"],
                    "position": q["position"],
                    "correct_option": k["correct_option"],
                    "explanation": k["explanation"],
                    "topic": q["topic"],
                    "qtype": q["qtype"],
                    "difficulty": q["difficulty"],
                }
            )
        return out


# ---- jobs, events, judge --------------------------------------------------------------------------------
class FakeJobs:
    """Replaces `app.jobs` inside a service. `update_progress` merges like Agent 2's: None leaves a field unchanged."""

    def __init__(self, workflow_error: BaseException | None = None) -> None:
        self.rows: dict[str, dict[str, Any]] = {}
        self.workflows: list[tuple[str, dict[str, Any]]] = []
        self.workflow_error = workflow_error
        self.n = 0

    async def create_job(self, _db: Any, user_id: str, kind: str, input: dict[str, Any]) -> str:
        self.n += 1
        job_id = str(UUID(int=0x1000 + self.n))
        self.rows[job_id] = {
            "id": job_id,
            "user_id": user_id,
            "kind": kind,
            "status": "queued",
            "input": input,
            "progress": {},
            "error_code": None,
            "created_at": datetime(2026, 11, 28, 10, 0, tzinfo=UTC).isoformat(),
        }
        return job_id

    async def get_job(self, _db: Any, user_id: str, job_id: str) -> dict[str, Any]:
        row = self.rows.get(job_id)
        if row is None or row["user_id"] != user_id:
            raise AppError(404, "not_found", "That job was not found.")
        return dict(row)

    async def update_progress(
        self,
        _db: Any,
        job_id: str,
        *,
        status: str | None = None,
        progress: dict[str, Any] | None = None,
        error_code: str | None = None,
    ) -> None:
        row = self.rows[job_id]
        if status is not None:
            row["status"] = status
        if progress is not None:
            row["progress"] = progress
        if error_code is not None:
            row["error_code"] = error_code

    async def start_workflow(self, _cfg: Any, name: str, payload: dict[str, Any]) -> None:
        if self.workflow_error:
            raise self.workflow_error
        self.workflows.append((name, payload))


@dataclass(frozen=True)
class Recorded:
    event_id: str
    created: bool
    points: int


class FakeEvents:
    def __init__(self, points: int = 2) -> None:
        self.points = points
        self.calls: list[dict[str, Any]] = []
        self.keys: set[str] = set()

    async def record(
        self, db: Any, user_id: str, *, type: str, ref_key: str, idempotency_key: str, **kw: Any
    ) -> Recorded:
        created = idempotency_key not in self.keys
        self.keys.add(idempotency_key)
        if created:
            self.calls.append(
                {"user_id": user_id, "type": type, "ref_key": ref_key, "idempotency_key": idempotency_key, **kw}
            )
            db.tables["learning_events"].append(
                {"id": f"ev-{len(self.calls)}", "user_id": user_id, "ref_key": ref_key, "type": type}
            )
        return Recorded(f"ev-{len(self.calls)}", created, self.points if created else 0)


@dataclass(frozen=True)
class QuizKey:
    question_id: str
    option_ids: list[str]
    correct_option_id: str
    topic: str | None
    qtype: str | None


@dataclass(frozen=True)
class QuizScore:
    total: int
    correct: int
    incorrect: int
    unanswered: int
    percent: float
    per_question: dict[str, bool]
    per_topic: dict[str, tuple[int, int]]
    per_type: dict[str, tuple[int, int]]


def score_quiz(keys: list[QuizKey], answers: dict[str, str | None]) -> QuizScore:
    """A faithful stand-in for judge.score_quiz (PRD QZ-10): unknown question or option ids are a 422."""
    known = {k.question_id: k for k in keys}
    for qid, opt in answers.items():
        if qid not in known or (opt is not None and opt not in known[qid].option_ids):
            raise AppError(422, "validation_error", "Unknown question or option.")
    per_q = {k.question_id: answers.get(k.question_id) == k.correct_option_id for k in keys}
    unanswered = sum(answers.get(k.question_id) is None for k in keys)
    correct = sum(per_q.values())
    topics: dict[str, tuple[int, int]] = {}
    for k in keys:
        if k.topic:
            c, n = topics.get(k.topic, (0, 0))
            topics[k.topic] = (c + per_q[k.question_id], n + 1)
    return QuizScore(
        len(keys), correct, len(keys) - correct - unanswered, unanswered, 100.0 * correct / len(keys), per_q, topics, {}
    )


def install_judge(monkeypatch: Any) -> None:
    monkeypatch.setitem(sys.modules, "app.judge", types.SimpleNamespace(QuizKey=QuizKey, score_quiz=score_quiz))


# ---- Agent 4's authoring, stood in --------------------------------------------------------------------------
class Authoring:
    """`practice.author_task` / `author_quiz`. `fail_on` names an activity title whose authoring raises."""

    def __init__(self, fail_on: set[str] | None = None, visible: int = 3, hidden: int = 2) -> None:
        self.fail_on, self.visible, self.hidden = fail_on or set(), visible, hidden
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def author_task(self, _db: Any, _cfg: Any, _ai: Any, _uid: str, **kw: Any) -> Any:
        from app.services.authored import AuthoredTask, AuthoredTest

        await asyncio.sleep(0)
        self.calls.append(("task", kw))
        if any(t in kw["topic"] for t in self.fail_on):
            raise AppError(502, "ai_invalid_output", "The task failed validation.")
        tests = [AuthoredTest(input=str(i), expected=str(i), visible=True) for i in range(self.visible)] + [
            AuthoredTest(input=f"HIDDEN-{i}", expected=f"HIDDEN-OUT-{i}", visible=False) for i in range(self.hidden)
        ]
        return AuthoredTask(
            title="T",
            statement_md="Print the number.",
            language=kw["language"] or "python",
            starter_code="# code",
            tests=tests,
            reference_solution="REFERENCE-SOLUTION-SENTINEL",
            topic="t",
            difficulty="beginner",
        )

    async def author_quiz(self, _db: Any, _cfg: Any, _ai: Any, _uid: str, **kw: Any) -> Any:
        from app.services.authored import AuthoredQuestion, AuthoredQuiz

        await asyncio.sleep(0)
        self.calls.append(("quiz", kw))
        if any(t in kw["topic"] for t in self.fail_on):
            raise AppError(502, "ai_invalid_output", "The quiz failed validation.")
        qs = [
            AuthoredQuestion(
                prompt=f"Question {i}?",
                options=[f"right {i}", f"wrong a{i}", f"wrong b{i}", f"wrong c{i}"],
                correct_index=i % 4,
                explanation=f"EXPLANATION-SENTINEL-{i}",
                topic="loops",
                qtype="conceptual",
                difficulty="beginner",
            )
            for i in range(1, kw["count"] + 1)
        ]
        return AuthoredQuiz(title="Q", questions=qs)

    def module(self) -> dict[str, Any]:
        return {"author_task": self.author_task, "author_quiz": self.author_quiz}
