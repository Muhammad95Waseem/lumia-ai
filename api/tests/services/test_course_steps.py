"""Course generation steps (PRD CRS-2..CRS-6, TD 4.10): one unit per call, idempotent, validated, a failed step leaves
a resumable job, outline cache, one generation at a time, refund once, and no half-built course is ever ready."""

from __future__ import annotations

from typing import Any

import pytest

from app.ai_schemas.course import CourseOutlineOut, ModuleReadingsOut, OutlineActivity, OutlineModule, ReadingOut
from app.errors import AppError
from app.services import courses as service
from app.steps import courses as steps
from tests.services.course_fakes import OTHER, UID, Authoring, CourseDB, FakeJobs
from tests.services.fakes import FakeAi, FakeLimits, install_services, no_slot


def act(type_: str, title: str, **kw: Any) -> OutlineActivity:
    return OutlineActivity(type=type_, title=title, **kw)


def outline_out(modules: list[OutlineModule] | None = None) -> CourseOutlineOut:
    return CourseOutlineOut(
        title="Python basics",
        description="A gentle start with Python for new programmers.",
        objectives=["Read code", "Write loops", "Use lists"],
        modules=modules
        or [
            OutlineModule(
                title="Basics",
                activities=[
                    act("reading", "What is Python", minutes=5),
                    act("reading", "Variables", minutes=6),
                    act("coding", "Print numbers", language="python"),
                    act("quiz", "Basics quiz"),
                ],
            ),
            OutlineModule(
                title="Control flow",
                activities=[
                    act("reading", "Loops"),
                    act("coding", "Sum a list", language="python"),
                    act("quiz", "Flow quiz"),
                ],
            ),
        ],
    )


def readings(n: int, tag: str = "x") -> ModuleReadingsOut:
    return ModuleReadingsOut(
        readings=[
            ReadingOut(markdown=f"# Reading {tag}{i}\n\n" + "A sentence about the topic. " * 20) for i in range(n)
        ]
    )


class Env:
    def __init__(self, monkeypatch: pytest.MonkeyPatch, authoring: Authoring | None = None, user: str = UID) -> None:
        self.db, self.jobs, self.lim = CourseDB(), FakeJobs(), FakeLimits()
        self.authoring = authoring or Authoring()
        self.user = user
        for mod in (service, steps):
            monkeypatch.setattr(mod, "jobs", self.jobs)
            monkeypatch.setattr(mod, "limits", self.lim)
        monkeypatch.setattr(steps, "gemini_slot", no_slot)
        install_services(monkeypatch, practice=self.authoring.module())
        self.monkeypatch = monkeypatch

    async def start(
        self, topic: str = "Python basics", level: str | None = "beginner", goals: str | None = None
    ) -> dict[str, str]:
        res = await service.start_course(
            self.db, None, self.user, topic=topic, level=level, goals=goals, source_session_id=None
        )  # type: ignore[arg-type]
        return {"job_id": res.job_id, "user_id": self.user, "course_id": res.course_id}

    async def call(self, name: str, ai: FakeAi, ids: dict[str, str], **extra: Any) -> dict[str, Any]:
        fn = {
            "outline": steps.course_outline,
            "module": steps.course_module,
            "activity": steps.course_activity,
            "finish": steps.course_finish,
        }[name]
        return await fn(self.db, None, ai, {**ids, **extra})  # type: ignore[arg-type]

    async def workflow(self, ai: FakeAi, ids: dict[str, str]) -> dict[str, Any]:
        """The TypeScript workflow in Python: outline, then each module's readings and its tasks and quizzes, three tries
        per step, and always a closing `course-finish`."""

        async def tries(name: str, **extra: Any) -> dict[str, Any]:
            last: AppError | None = None
            for _ in range(3):
                try:
                    return await self.call(name, ai, ids, **extra)
                except AppError as exc:
                    last = exc
            assert last is not None
            raise last

        failure: str | None = None
        try:
            out = await tries("outline")
            for m in out["modules"]:
                await tries("module", module_id=m["module_id"])
                for a in m["activities"]:
                    if a["type"] != "reading" and not a["ready"]:
                        await tries("activity", activity_id=a["activity_id"])
        except AppError as exc:
            failure = exc.code
        return await self.call(
            "finish", ai, ids, **({"outcome": "failed", "error_code": failure} if failure else {"outcome": "done"})
        )


async def ready_course(env: Env, ids: dict[str, str]) -> FakeAi:
    ai = FakeAi(json_replies=[outline_out(), readings(2), readings(1)])
    assert (await env.workflow(ai, ids))["state"] == "ready"
    return ai


# ---- outline ---------------------------------------------------------------------------------------------
async def test_the_outline_is_validated_saved_and_reported(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    ai = FakeAi(json_replies=[outline_out()])
    res = await env.call("outline", ai, ids)
    assert (
        res["created"] is True and res["waiting"] is False and [len(m["activities"]) for m in res["modules"]] == [4, 3]
    )
    course = env.db.course(ids["course_id"])
    assert (course["required_count"], course["modules_total"], course["generation_state"], course["title"]) == (
        7,
        2,
        "generating",
        "Python basics",
    )
    quiz = next(a for a in env.db.acts(ids["course_id"]) if a["title"] == "Basics quiz")
    assert quiz["config"] == {"pass_threshold": 0.7, "question_count": 8}
    job = env.jobs.rows[ids["job_id"]]
    assert job["status"] == "running" and job["progress"]["stage"] == "modules"
    assert (job["progress"]["step"], job["progress"]["total_steps"]) == (1, 8) and job["progress"]["slot"]
    assert "Python" in ai.json_calls[0]["prompt"] and "<course_request>" in ai.json_calls[0]["prompt"]
    again = await env.call("outline", ai, ids)  # a repeated step changes nothing
    assert again["created"] is False and len(ai.json_calls) == 1 and len(env.db.tables["course_modules"]) == 2


@pytest.mark.parametrize("case", ["too_many", "starts_with_quiz", "duplicate", "four_tasks"])
async def test_an_invalid_outline_is_refused_and_nothing_is_saved(monkeypatch: pytest.MonkeyPatch, case: str) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    if case == "too_many":
        mods = [
            OutlineModule(title=f"Module {i}", activities=[act("reading", f"Read {i}.{j}") for j in range(n)])
            for i, n in enumerate((6, 6, 4))
        ]
    elif case == "starts_with_quiz":
        mods = [OutlineModule(title="Module", activities=[act("quiz", "First quiz"), act("reading", "Reading")])]
    elif case == "duplicate":
        mods = [OutlineModule(title="Module", activities=[act("reading", "Same title"), act("reading", "same  TITLE")])]
    else:
        mods = [
            OutlineModule(
                title="Module", activities=[act("reading", "Intro"), *[act("coding", f"Task {i}") for i in range(4)]]
            )
        ]
    with pytest.raises(AppError) as e:
        await env.call("outline", FakeAi(json_replies=[outline_out(mods)]), ids)
    assert e.value.code == "ai_invalid_output" and env.db.tables["course_modules"] == []
    assert env.jobs.rows[ids["job_id"]]["error_code"] == "ai_invalid_output"  # the error code is recorded (CRS-2)


async def test_the_outline_cache_is_used_for_the_same_topic_and_level(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    first = await env.start()
    await env.call("outline", FakeAi(json_replies=[outline_out()]), first)
    assert env.db.tables["course_outline_cache"][0]["outline"]["title"] == "Python basics"
    env.db.course(first["course_id"])["generation_state"] = "ready"  # the first generation is over
    env.db.tables["slots"].clear()  # and it released its slot

    env.user = OTHER
    ids = await env.start()  # another user, same topic and level
    assert env.jobs.rows[ids["job_id"]]["input"]["use_cache"] is True
    ai = FakeAi()
    res = await env.call("outline", ai, ids)
    assert ai.json_calls == [] and res["created"] is True and env.db.course(ids["course_id"])["modules_total"] == 2


async def test_goals_are_personal_so_the_cache_is_neither_read_nor_written(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    first = await env.start()
    await env.call("outline", FakeAi(json_replies=[outline_out()]), first)
    env.db.course(first["course_id"])["generation_state"] = "ready"
    env.db.tables["course_outline_cache"].clear()
    env.db.tables["course_outline_cache"].append(
        {"topic_key": "python basics", "level_key": "beginner", "outline": {"title": "cached"}}
    )
    ids = await env.start(goals="I want a job as a tester")
    ai = FakeAi(json_replies=[outline_out()])
    await env.call("outline", ai, ids)
    assert len(ai.json_calls) == 1 and "I want a job as a tester" in ai.json_calls[0]["prompt"]
    assert env.db.tables["course_outline_cache"][0]["outline"] == {"title": "cached"}  # untouched


# ---- one generation at a time ----------------------------------------------------------------------
async def test_the_global_slot_makes_other_courses_wait_in_the_queue(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    env.db.tables["slots"].append({"slot": "held", "owner": OTHER})
    ai = FakeAi(json_replies=[outline_out()])
    waiting = await env.call("outline", ai, ids)
    assert waiting == {"waiting": True, "modules": []} and ai.json_calls == []
    job = env.jobs.rows[ids["job_id"]]
    assert job["status"] == "queued" and job["progress"]["stage"] == "queued"
    env.db.tables["slots"].clear()
    assert (await env.call("outline", ai, ids))["created"] is True and len(env.db.tables["slots"]) == 1


async def test_a_stale_slot_of_the_same_user_does_not_block_their_retry(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    env.db.tables["slots"].append({"slot": "old", "owner": UID})
    res = await env.call("outline", FakeAi(json_replies=[outline_out()]), ids)
    assert res["created"] is True and "slot" not in env.jobs.rows[ids["job_id"]]["progress"]


async def test_a_second_generation_for_the_same_user_is_a_409_and_a_new_user_is_not_blocked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = Env(monkeypatch)
    await env.start()
    with pytest.raises(AppError) as e:
        await env.start("Another topic")
    assert e.value.status == 409 and e.value.code == "job_in_progress" and len(env.db.tables["courses"]) == 1
    assert len(env.jobs.rows) == 1  # no job for a refused start
    env.user = OTHER
    await env.start("Another topic")
    assert len(env.db.tables["courses"]) == 2


# ---- modules ---------------------------------------------------------------------------------------
async def outlined(
    monkeypatch: pytest.MonkeyPatch, authoring: Authoring | None = None
) -> tuple[Env, dict[str, str], dict[str, Any]]:
    env = Env(monkeypatch, authoring)
    ids = await env.start()
    out = await env.call("outline", FakeAi(json_replies=[outline_out()]), ids)
    return env, ids, out


async def test_a_module_saves_its_readings_once(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch)
    ai = FakeAi(json_replies=[readings(2)])
    module = out["modules"][0]["module_id"]
    res = await env.call("module", ai, ids, module_id=module)
    assert res == {"saved": 2} and len(env.db.tables["reading_contents"]) == 2
    prompt = ai.json_calls[0]["prompt"]
    assert "What is Python" in prompt and "Variables" in prompt and "Print numbers" not in prompt  # only its readings
    assert (await env.call("module", ai, ids, module_id=module))["skipped"] == "already_done" and len(
        ai.json_calls
    ) == 1
    assert env.db.course(ids["course_id"])["modules_ready"] == 0  # its task and quiz are still pending
    assert env.jobs.rows[ids["job_id"]]["progress"]["step"] == 2


async def test_a_module_with_the_wrong_number_of_readings_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch)
    with pytest.raises(AppError) as e:
        await env.call("module", FakeAi(json_replies=[readings(1)]), ids, module_id=out["modules"][0]["module_id"])
    assert e.value.code == "ai_invalid_output" and env.db.tables["reading_contents"] == []


async def test_raw_html_in_a_reading_is_refused_but_code_blocks_are_fine(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch)
    body = "# T\n\n" + "Some text. " * 40
    bad = ModuleReadingsOut(
        readings=[ReadingOut(markdown=body + "<script>alert(1)</script>"), ReadingOut(markdown=body)]
    )
    with pytest.raises(AppError):
        await env.call("module", FakeAi(json_replies=[bad]), ids, module_id=out["modules"][0]["module_id"])
    fenced = body + '\n```html\n<div onclick="x()">demo</div>\n```\n'
    ok = ModuleReadingsOut(readings=[ReadingOut(markdown=fenced), ReadingOut(markdown=body)])
    assert (await env.call("module", FakeAi(json_replies=[ok]), ids, module_id=out["modules"][0]["module_id"]))[
        "saved"
    ] == 2


async def test_a_module_of_another_course_is_a_404(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, _ = await outlined(monkeypatch)
    with pytest.raises(AppError) as e:
        await env.call("module", FakeAi(), ids, module_id="00000000-0000-0000-0000-000000000001")
    assert e.value.status == 404


# ---- coding tasks and quizzes ---------------------------------------------------------------------------
async def test_a_coding_task_keeps_hidden_tests_and_the_solution_in_the_secret_table(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env, ids, out = await outlined(monkeypatch)
    await env.call("module", FakeAi(json_replies=[readings(2)]), ids, module_id=out["modules"][0]["module_id"])
    task = next(a for a in out["modules"][0]["activities"] if a["type"] == "coding")
    res = await env.call("activity", FakeAi(), ids, activity_id=task["activity_id"])
    assert res == {"saved": True}
    d = env.db.tables["coding_task_defs"][0]
    assert len(d["visible_tests"]) == 3 and set(d["visible_tests"][0]) == {
        "input",
        "expected",
        "visible",
        "compare",
        "tolerance",
    }
    assert "HIDDEN" not in str(d) and "REFERENCE" not in str(d)  # the browser-readable row has no secrets
    secret = env.db.tables["coding_task_secrets"][0]
    assert len(secret["hidden_tests"]) == 2 and secret["reference_solution"] == "REFERENCE-SOLUTION-SENTINEL"
    kind, kw = env.authoring.calls[0]
    assert (
        kind == "task"
        and kw["language"] == "python"
        and "The learner has read: What is Python; Variables" in kw["context"]
    )
    assert (await env.call("activity", FakeAi(), ids, activity_id=task["activity_id"]))["skipped"] == "already_done"
    assert len(env.authoring.calls) == 1


async def test_a_quiz_stores_four_options_and_its_key_apart(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch)
    quiz = next(a for a in out["modules"][0]["activities"] if a["type"] == "quiz")
    await env.call("activity", FakeAi(), ids, activity_id=quiz["activity_id"])
    assert len(env.db.tables["quiz_questions"]) == 8 and all(
        len(q["options"]) == 4 for q in env.db.tables["quiz_questions"]
    )
    assert not any("correct" in k or "explanation" in k for q in env.db.tables["quiz_questions"] for k in q)
    assert len(env.db.tables["quiz_question_keys"]) == 8
    assert env.authoring.calls[0][1]["count"] == 8


@pytest.mark.parametrize("visible", [2, 4])
async def test_a_task_without_exactly_three_visible_tests_is_refused(
    monkeypatch: pytest.MonkeyPatch, visible: int
) -> None:
    env, ids, out = await outlined(monkeypatch, Authoring(visible=visible))
    task = next(a for a in out["modules"][0]["activities"] if a["type"] == "coding")
    with pytest.raises(AppError) as e:
        await env.call("activity", FakeAi(), ids, activity_id=task["activity_id"])
    assert e.value.code == "ai_invalid_output" and env.db.tables["coding_task_defs"] == []


async def test_an_authoring_failure_is_recorded_and_saves_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch, Authoring(fail_on={"Basics quiz"}))
    quiz = next(a for a in out["modules"][0]["activities"] if a["type"] == "quiz")
    with pytest.raises(AppError):
        await env.call("activity", FakeAi(), ids, activity_id=quiz["activity_id"])
    assert env.db.tables["quiz_questions"] == [] and env.jobs.rows[ids["job_id"]]["error_code"] == "ai_invalid_output"


async def test_a_reading_is_made_by_its_module_not_by_the_activity_step(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch)
    reading = out["modules"][0]["activities"][0]
    res = await env.call("activity", FakeAi(), ids, activity_id=reading["activity_id"])
    assert "skipped" in res and env.authoring.calls == []


# ---- finish, failure and resume --------------------------------------------------------------------------
async def test_a_course_is_ready_only_when_every_part_exists(monkeypatch: pytest.MonkeyPatch) -> None:
    env, ids, out = await outlined(monkeypatch)
    with pytest.raises(AppError) as e:
        await env.call("finish", FakeAi(), ids, outcome="done")
    assert e.value.status == 422 and e.value.details["reason"] == "course_incomplete"
    assert env.db.course(ids["course_id"])["generation_state"] == "generating"  # a half-built course is never ready
    assert env.jobs.rows[ids["job_id"]]["status"] != "done"


async def test_a_full_run_ends_ready_with_monotonic_progress_and_a_released_slot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    seen: list[int] = []
    real = env.jobs.update_progress

    async def spy(db: Any, job_id: str, **kw: Any) -> None:
        await real(db, job_id, **kw)
        if kw.get("progress"):
            seen.append(kw["progress"]["step"])

    monkeypatch.setattr(env.jobs, "update_progress", spy)
    res = await env.workflow(FakeAi(json_replies=[outline_out(), readings(2), readings(1)]), ids)
    assert res == {"state": "ready"}
    course = env.db.course(ids["course_id"])
    assert (course["generation_state"], course["modules_ready"]) == ("ready", 2)
    assert all(a["content_state"] == "ready" for a in env.db.acts(ids["course_id"]))
    job = env.jobs.rows[ids["job_id"]]
    assert job["status"] == "done" and job["progress"]["step"] == job["progress"]["total_steps"] == 8
    assert seen == sorted(seen) and env.db.tables["slots"] == [] and env.lim.refunded == []


async def test_a_failure_refunds_once_and_keeps_the_completed_parts(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch, Authoring(fail_on={"Sum a list"}))
    ids = await env.start()
    ai = FakeAi(json_replies=[outline_out(), readings(2), readings(1)])
    res = await env.workflow(ai, ids)
    assert res == {"state": "failed", "refunded": True}
    course = env.db.course(ids["course_id"])
    assert course["generation_state"] == "failed" and course["error_code"] == "ai_invalid_output"
    job = env.jobs.rows[ids["job_id"]]
    assert job["status"] == "failed" and job["error_code"] == "ai_invalid_output" and env.db.tables["slots"] == []
    assert len(env.lim.refunded) == 1 and [i["activity"] for i in env.lim.refunded[0]] == ["course_gen", "gemini"]
    assert env.lim.refunded[0][1]["n"] == 16
    again = await env.call("finish", ai, ids, outcome="failed", error_code="ai_invalid_output")
    assert again["refunded"] is False and len(env.lim.refunded) == 1  # a repeated finish refunds nothing
    ready = [a["title"] for a in env.db.acts(ids["course_id"]) if a["content_state"] == "ready"]
    assert {"What is Python", "Variables", "Print numbers", "Basics quiz", "Loops"} <= set(ready)


async def test_a_new_run_resumes_a_failed_course_without_redoing_saved_parts(monkeypatch: pytest.MonkeyPatch) -> None:
    broken = Authoring(fail_on={"Sum a list"})
    env = Env(monkeypatch, broken)
    ids = await env.start()
    ai = FakeAi(json_replies=[outline_out(), readings(2), readings(1)])
    assert (await env.workflow(ai, ids))["state"] == "failed"
    gemini_calls = len(ai.json_calls)  # outline + two modules
    assert gemini_calls == 3

    working = Authoring()
    install_services(monkeypatch, practice=working.module())
    resumed = await service.start_course(
        env.db, None, UID, topic="Python basics", level="beginner", goals=None, source_session_id=None
    )  # type: ignore[arg-type]
    assert resumed.course_id == ids["course_id"] and resumed.reused is True and resumed.job_id != ids["job_id"]
    assert len(env.db.tables["courses"]) == 1 and env.db.course(ids["course_id"])["generation_state"] == "queued"
    ids2 = {"job_id": resumed.job_id, "user_id": UID, "course_id": resumed.course_id}
    assert (await env.workflow(ai, ids2))["state"] == "ready"
    assert len(ai.json_calls) == gemini_calls  # nothing was generated twice
    assert [kind for kind, _ in working.calls] == ["task", "quiz"]  # only "Sum a list" and "Flow quiz"
    assert all(a["content_state"] == "ready" for a in env.db.acts(ids["course_id"]))
    assert env.jobs.rows[ids2["job_id"]]["status"] == "done" and env.db.tables["slots"] == []


async def test_a_course_deleted_while_queued_stops_cleanly(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    env.db.tables["courses"].clear()
    assert (await env.call("outline", FakeAi(), ids))["skipped"] == "course_deleted"
    done = await env.call("finish", FakeAi(), ids, outcome="done")
    assert done["state"] == "skipped"
    failed = await env.call("finish", FakeAi(), ids, outcome="failed", error_code="x")
    assert failed["refunded"] is False and env.lim.refunded == []  # the user deleted it: nothing to refund


@pytest.mark.parametrize("payload", [{}, {"job_id": "x", "user_id": UID, "course_id": "y"}])
async def test_step_payloads_are_validated(monkeypatch: pytest.MonkeyPatch, payload: dict[str, str]) -> None:
    env = Env(monkeypatch)
    with pytest.raises(AppError) as e:
        await steps.course_outline(env.db, None, FakeAi(), payload)  # type: ignore[arg-type]
    assert e.value.status == 422
    ids = await env.start()
    with pytest.raises(AppError) as e2:
        await env.call("finish", FakeAi(), ids, outcome="maybe")
    assert e2.value.status == 422


async def test_a_job_of_another_user_is_not_reachable_by_a_step(monkeypatch: pytest.MonkeyPatch) -> None:
    env = Env(monkeypatch)
    ids = await env.start()
    with pytest.raises(AppError) as e:
        await env.call("outline", FakeAi(), {**ids, "user_id": OTHER})
    assert e.value.status == 404 and env.db.tables["course_modules"] == []
