"""Course generation steps (Contract 5.3, TD 4.10, PRD CRS-2..CRS-4).

A Vercel Workflow calls these through POST /api/internal/steps/<name>; each call does ONE unit of work, validates it,
saves it atomically (SQL functions of migration 0031), writes progress, returns a small dict, and is safe to run twice:
* ``course-outline``   the outline (from the cache when allowed), saved with every activity row in place;
* ``course-module``    the readings of one module, one Gemini call;
* ``course-activity``  one coding task (``practice.author_task``) or one quiz (``practice.author_quiz``);
* ``course-finish``    outcome ``done`` makes the course ready; outcome ``failed`` marks it failed, refunds the charge once
                       and releases the global slot.
The job row is the source of truth. A step that raises records its error code on the job (and leaves the status),
the workflow retries it twice, and only then calls ``course-finish`` with ``failed``. A new run on a failed course
skips everything already saved. Payloads carry ids only; topic, level and goals are read from the job row.
"""

from __future__ import annotations

import contextlib
import logging
import re
from collections.abc import Awaitable
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Final, cast
from uuid import UUID

from postgrest.exceptions import APIError

from app import jobs, limits
from app.ai_schemas.course import CourseOutlineOut, ModuleReadingsOut
from app.errors import AppError
from app.jobs import step
from app.prompts.course import OUTLINE_SYSTEM, READINGS_SYSTEM, build_outline_prompt, build_readings_prompt
from app.services.courses import course_charge_items
from app.slots import gemini_slot

if TYPE_CHECKING:
    from supabase import AsyncClient

    from app.config import Settings
    from app.gemini import Gemini

log = logging.getLogger("lumia")

SLOT_RESOURCE: Final = "course_generation"
SLOT_TTL_SECONDS: Final = 1800
MAX_ACTIVITIES: Final = 15
MAX_CODING: Final = 3
MAX_QUIZZES: Final = 5
QUIZ_QUESTIONS: Final = 8
PASS_THRESHOLD: Final = 0.7  # PRD 6.6.5: the default quiz threshold is 70 %
_FENCE = re.compile(r"```.*?```", re.DOTALL)
_RAW_HTML = re.compile(r"</?[A-Za-z][^>\n]*>")
_SCRIPTY = re.compile(r"javascript:|data:text/html|\bon(?:error|load|click|mouseover)\s*=", re.IGNORECASE)


def _invalid(text: str = "The generated content did not pass validation.") -> AppError:
    return AppError(502, "ai_invalid_output", text)


def _ids(payload: dict[str, Any], *names: str) -> list[str]:
    out: list[str] = []
    for n in names:
        try:
            out.append(str(UUID(str(payload[n]))))
        except (KeyError, ValueError):
            raise AppError(422, "validation_error", f"The step payload field '{n}' is missing or invalid.") from None
    return out


def _rows(res: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], res.data or [])


async def _course(db: AsyncClient, user_id: str, course_id: str) -> dict[str, Any] | None:
    rows = _rows(
        await db.table("courses")
        .select("id,title,description,objectives,generation_state,modules_total,topic_key,level_key")
        .eq("id", course_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    return rows[0] if rows else None


async def _structure(db: AsyncClient, user_id: str, course_id: str) -> dict[str, Any]:
    res = await db.rpc("course_structure_json", {"p_user": user_id, "p_course": course_id}).execute()
    return cast(dict[str, Any], res.data or {"modules": []})


def _slot_of(job: dict[str, Any]) -> str | None:
    progress = job.get("progress")
    slot = progress.get("slot") if isinstance(progress, dict) else None
    return str(slot) if slot else None


async def _guarded(db: AsyncClient, job_id: str, work: Awaitable[dict[str, Any]]) -> dict[str, Any]:
    """Record the error code of a failed step on the job (status unchanged: the workflow decides to retry), then re-raise."""
    try:
        return await work
    except Exception as exc:
        code = exc.code if isinstance(exc, AppError) else "internal_error"
        with contextlib.suppress(Exception):
            await jobs.update_progress(db, job_id, error_code=code)
        raise


async def _counts(db: AsyncClient, user_id: str, course_id: str) -> tuple[int, int]:
    """(steps done, steps in total): outline + one per module + one per coding task or quiz + finish. Derived from
    what is saved, so a repeated or resumed step never counts twice."""
    course = await _course(db, user_id, course_id)
    total_modules = int(course["modules_total"]) if course else 0
    if not total_modules:
        return 0, 0
    acts = _rows(
        await db.table("course_activities")
        .select("module_id,type,content_state")
        .eq("course_id", course_id)
        .eq("user_id", user_id)
        .execute()
    )
    pending_readings = {a["module_id"] for a in acts if a["type"] == "reading" and a["content_state"] == "pending"}
    modules_done = len({a["module_id"] for a in acts} - pending_readings)
    others = [a for a in acts if a["type"] != "reading"]
    done = 1 + modules_done + sum(1 for a in others if a["content_state"] == "ready")
    return done, 2 + total_modules + len(others)


async def _progress(
    db: AsyncClient,
    user_id: str,
    job_id: str,
    course_id: str,
    stage: str,
    message: str,
    slot: str | None,
    status: str = "running",
) -> None:
    done, total = await _counts(db, user_id, course_id)
    progress: dict[str, Any] = {"stage": stage, "step": done, "total_steps": total, "message": message}
    if slot:
        progress["slot"] = slot  # carried on the job so a later step can release it
    await jobs.update_progress(db, job_id, status=status, progress=progress)


# ---- course-outline -----------------------------------------------------------------------------------
def build_outline(out: CourseOutlineOut) -> dict[str, Any]:
    """The rules of PRD UL-3 and CRS-3 that are code, not prompt: counts, order, uniqueness. Returns the storable outline."""
    acts = [a for m in out.modules for a in m.activities]
    if (
        len(acts) > MAX_ACTIVITIES
        or sum(a.type == "coding" for a in acts) > MAX_CODING
        or sum(a.type == "quiz" for a in acts) > MAX_QUIZZES
    ):
        raise _invalid("The generated outline is too large.")
    if acts[0].type != "reading" or not acts[0].required or not any(a.required for a in acts):
        raise _invalid("The generated outline does not start with a required reading.")
    seen: set[str] = set()
    for a in acts:
        key = " ".join(a.title.lower().split())
        if key in seen:
            raise _invalid("The generated outline repeats an activity.")
        seen.add(key)
    modules: list[dict[str, Any]] = []
    for m in out.modules:
        items: list[dict[str, Any]] = []
        for a in m.activities:
            config: dict[str, Any]
            if a.type == "reading":
                config = {"estimated_minutes": a.minutes or None}
            elif a.type == "coding":
                config = {"language": a.language if a.language != "none" else "python"}
            else:
                config = {"pass_threshold": PASS_THRESHOLD, "question_count": QUIZ_QUESTIONS}
            items.append({"type": a.type, "title": a.title.strip(), "required": a.required, "config": config})
        modules.append({"title": m.title.strip(), "activities": items})
    return {
        "title": out.title.strip(),
        "description": out.description.strip(),
        "objectives": [o.strip() for o in out.objectives],
        "modules": modules,
    }


def _cached(row: dict[str, Any] | None) -> dict[str, Any] | None:
    o = row.get("outline") if row else None
    ok = isinstance(o, dict) and all(k in o for k in ("title", "description", "objectives", "modules"))
    return cast(dict[str, Any], o) if ok else None


async def _acquire_slot(db: AsyncClient, user_id: str) -> tuple[str | None, bool]:
    """(slot id, must wait). One course generation runs at a time across the app (TD 7.7); the same user already
    holding a slot (a crashed earlier run) does not block the user's own retry."""
    res = await db.rpc(
        "acquire_slot",
        {
            "p_resource": SLOT_RESOURCE,
            "p_owner": user_id,
            "p_max_total": 1,
            "p_max_per_owner": 1,
            "p_ttl_seconds": SLOT_TTL_SECONDS,
        },
    ).execute()
    value = str(res.data)
    if value == "busy":
        return None, True
    return (None if value == "owner_busy" else value), False


async def _outline(db: AsyncClient, ai: Gemini, job_id: str, user_id: str, course_id: str) -> dict[str, Any]:
    job = await jobs.get_job(db, user_id, job_id)
    course = await _course(db, user_id, course_id)
    if course is None:
        return {"skipped": "course_deleted", "modules": []}
    slot = _slot_of(job)
    structure = await _structure(db, user_id, course_id)
    if structure["modules"]:  # already saved: a retry or a resumed course
        await _progress(db, user_id, job_id, course_id, "modules", "Writing the lessons", slot)
        return {**structure, "created": False, "waiting": False}

    if slot is None:
        slot, waiting = await _acquire_slot(db, user_id)
        if waiting:
            await jobs.update_progress(
                db,
                job_id,
                status="queued",
                progress={
                    "stage": "queued",
                    "step": 0,
                    "total_steps": 0,
                    "message": "Waiting for a free place in the queue",
                },
            )
            return {"waiting": True, "modules": []}

    spec = cast(dict[str, Any], job.get("input") or {})
    from_cache = False
    outline: dict[str, Any] | None = None
    if spec.get("use_cache"):
        outline = _cached(
            next(
                iter(
                    _rows(
                        await db.table("course_outline_cache")
                        .select("outline")
                        .eq("topic_key", course["topic_key"])
                        .eq("level_key", course["level_key"])
                        .limit(1)
                        .execute()
                    )
                ),
                None,
            )
        )
        from_cache = outline is not None
    if outline is None:
        topic, level, goals = str(spec.get("topic") or ""), spec.get("level"), spec.get("goals")
        if not topic:
            raise AppError(422, "validation_error", "The job has no topic.")
        await jobs.update_progress(
            db,
            job_id,
            status="running",
            progress={
                "stage": "outline",
                "step": 0,
                "total_steps": 0,
                "message": "Designing the course",
                **({"slot": slot} if slot else {}),
            },
        )
        async with gemini_slot(db, user_id):
            out = await ai.generate_json(
                CourseOutlineOut,
                system=OUTLINE_SYSTEM,
                max_output_tokens=2048,
                prompt=build_outline_prompt(topic, level, goals),
            )
        outline = build_outline(out)

    try:
        saved = await db.rpc(
            "save_course_outline",
            {
                "p_user": user_id,
                "p_course": course_id,
                "p_title": outline["title"],
                "p_description": outline["description"],
                "p_objectives": outline["objectives"],
                "p_modules": outline["modules"],
            },
        ).execute()
    except APIError as exc:
        if getattr(exc, "code", None) == "P0001" and "outline_invalid" in str(getattr(exc, "message", "")):
            raise _invalid("The generated outline did not pass validation.") from exc
        raise
    if spec.get("use_cache") and not from_cache:  # only outlines made without personal goals are shared
        await (
            db.table("course_outline_cache")
            .upsert(
                {"topic_key": course["topic_key"], "level_key": course["level_key"], "outline": outline},
                on_conflict="topic_key,level_key",
            )
            .execute()
        )
    await _progress(db, user_id, job_id, course_id, "modules", "Writing the lessons", slot)
    return {**cast(dict[str, Any], saved.data), "waiting": False}


@step("course-outline")
async def course_outline(db: AsyncClient, cfg: Settings, ai: Gemini, payload: dict[str, Any]) -> dict[str, Any]:
    job_id, user_id, course_id = _ids(payload, "job_id", "user_id", "course_id")
    return await _guarded(db, job_id, _outline(db, ai, job_id, user_id, course_id))


# ---- course-module --------------------------------------------------------------------------------------
def check_markdown(md: str) -> str:
    """Readings are plain Markdown: raw HTML or script-like text outside code blocks is refused (sanitised again on render)."""
    outside = _FENCE.sub("", md)
    if _RAW_HTML.search(outside) or _SCRIPTY.search(outside):
        raise _invalid("A generated reading contained markup that is not allowed.")
    return md.strip()


async def _module(
    db: AsyncClient, ai: Gemini, job_id: str, user_id: str, course_id: str, module_id: str
) -> dict[str, Any]:
    job = await jobs.get_job(db, user_id, job_id)
    course = await _course(db, user_id, course_id)
    if course is None:
        return {"skipped": "course_deleted", "saved": 0}
    modules = _rows(
        await db.table("course_modules")
        .select("id,position,title")
        .eq("course_id", course_id)
        .eq("user_id", user_id)
        .order("position")
        .execute()
    )
    mine = next((m for m in modules if str(m["id"]) == module_id), None)
    if mine is None:
        raise AppError(404, "not_found", "That module was not found.")
    readings = _rows(
        await db.table("course_activities")
        .select("id,title,content_state")
        .eq("module_id", module_id)
        .eq("user_id", user_id)
        .eq("type", "reading")
        .order("position")
        .execute()
    )
    pending = [r for r in readings if r["content_state"] == "pending"]
    if not pending:
        return {"skipped": "already_done", "saved": 0}

    async with gemini_slot(db, user_id):
        out = await ai.generate_json(
            ModuleReadingsOut,
            system=READINGS_SYSTEM,
            max_output_tokens=4096,
            prompt=build_readings_prompt(
                str(course["title"]),
                str(course["description"]),
                list(course["objectives"] or []),
                str(mine["title"]),
                int(mine["position"]),
                [str(m["title"]) for m in modules],
                [str(r["title"]) for r in pending],
            ),
        )
    if len(out.readings) != len(pending):
        raise _invalid("The number of generated readings does not match the outline.")
    items = [
        {"activity_id": str(p["id"]), "content": check_markdown(r.markdown)}
        for p, r in zip(pending, out.readings, strict=True)
    ]
    saved = await db.rpc(
        "save_course_module", {"p_user": user_id, "p_course": course_id, "p_module": module_id, "p_readings": items}
    ).execute()
    await _progress(db, user_id, job_id, course_id, "activities", f"Writing {mine['title']}", _slot_of(job))
    return {"saved": int(cast(dict[str, Any], saved.data).get("saved", len(items)))}


@step("course-module")
async def course_module(db: AsyncClient, cfg: Settings, ai: Gemini, payload: dict[str, Any]) -> dict[str, Any]:
    job_id, user_id, course_id, module_id = _ids(payload, "job_id", "user_id", "course_id", "module_id")
    return await _guarded(db, job_id, _module(db, ai, job_id, user_id, course_id, module_id))


# ---- course-activity ------------------------------------------------------------------------------------
def task_payload(task: Any) -> dict[str, Any]:
    """AuthoredTask -> the stored shape: tests as AuthoredTest.model_dump() objects (SD7), hidden ones server-only."""
    visible = [t.model_dump() for t in task.tests if t.visible]
    hidden = [t.model_dump() for t in task.tests if not t.visible]
    if len(visible) != 3 or len(hidden) < 2 or not str(task.reference_solution).strip():
        raise _invalid("The generated coding task does not have the required tests.")
    return {
        "language": task.language,
        "statement": task.statement_md,
        "starter_code": task.starter_code,
        "difficulty": task.difficulty,
        "visible_tests": visible,
        "hidden_tests": hidden,
        "reference_solution": task.reference_solution,
    }


def quiz_payload(quiz: Any) -> dict[str, Any]:
    qs = [q.model_dump() for q in quiz.questions]
    if not qs or any(
        len(q["options"]) != 4 or len(set(q["options"])) != 4 or not 0 <= q["correct_index"] <= 3 for q in qs
    ):
        raise _invalid("The generated quiz did not pass validation.")
    return {"questions": qs}


async def _activity(
    db: AsyncClient, cfg: Settings, ai: Gemini, job_id: str, user_id: str, course_id: str, activity_id: str
) -> dict[str, Any]:
    from app.services import practice  # Agent 4 (Contract 5.5): imported when needed

    job = await jobs.get_job(db, user_id, job_id)
    course = await _course(db, user_id, course_id)
    if course is None:
        return {"skipped": "course_deleted"}
    rows = _rows(
        await db.table("course_activities")
        .select("id,module_id,position,type,title,config,content_state")
        .eq("id", activity_id)
        .eq("course_id", course_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not rows:
        raise AppError(404, "not_found", "That activity was not found.")
    act = rows[0]
    if act["type"] == "reading" or act["content_state"] == "ready":
        return {"skipped": "already_done" if act["type"] != "reading" else "reading_is_made_by_its_module"}

    module = _rows(
        await db.table("course_modules")
        .select("title")
        .eq("id", act["module_id"])
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    covered = _rows(
        await db.table("course_activities")
        .select("title")
        .eq("course_id", course_id)
        .eq("user_id", user_id)
        .eq("type", "reading")
        .lt("position", act["position"])
        .order("position")
        .execute()
    )
    topic = f"{act['title']} (course: {course['title']}; module: {module[0]['title'] if module else ''})"[:300]
    context = (
        f"Course: {course['title']}. {course['description']} Objectives: {'; '.join(course['objectives'] or [])}. "
        f"The learner has read: {'; '.join(str(c['title']) for c in covered)}."
    )[:1500]
    config = cast(dict[str, Any], act.get("config") or {})

    if act["type"] == "coding":
        task = await practice.author_task(
            db, cfg, ai, user_id, topic=topic, context=context, language=config.get("language"), difficulty=None
        )
        data = {"p_coding": task_payload(task), "p_quiz": None}
    else:
        quiz = await practice.author_quiz(
            db,
            cfg,
            ai,
            user_id,
            topic=topic,
            context=context,
            count=int(config.get("question_count") or QUIZ_QUESTIONS),
            difficulty=None,
        )
        data = {"p_coding": None, "p_quiz": quiz_payload(quiz)}
    saved = await db.rpc(
        "save_course_activity", {"p_user": user_id, "p_course": course_id, "p_activity": activity_id, **data}
    ).execute()
    await _progress(db, user_id, job_id, course_id, "activities", f"Preparing {act['title']}", _slot_of(job))
    return {"saved": bool(cast(dict[str, Any], saved.data).get("created"))}


@step("course-activity")
async def course_activity(db: AsyncClient, cfg: Settings, ai: Gemini, payload: dict[str, Any]) -> dict[str, Any]:
    job_id, user_id, course_id, activity_id = _ids(payload, "job_id", "user_id", "course_id", "activity_id")
    return await _guarded(db, job_id, _activity(db, cfg, ai, job_id, user_id, course_id, activity_id))


# ---- course-finish --------------------------------------------------------------------------------------
async def _release(db: AsyncClient, slot: str | None) -> None:
    if slot:
        with contextlib.suppress(Exception):  # an expired slot is already gone
            await db.rpc("release_slot", {"p_resource": SLOT_RESOURCE, "p_slot": slot}).execute()


async def _finish(
    db: AsyncClient, cfg: Settings, job_id: str, user_id: str, course_id: str, outcome: str, error_code: str
) -> dict[str, Any]:
    job = await jobs.get_job(db, user_id, job_id)
    slot = _slot_of(job)
    if outcome == "done":
        try:
            await db.rpc("finish_course", {"p_user": user_id, "p_course": course_id}).execute()
        except APIError as exc:
            message = str(getattr(exc, "message", ""))
            if getattr(exc, "code", None) == "P0001" and message == "course_incomplete":
                raise AppError(
                    422, "validation_error", "Some parts of the course are not ready yet.", reason="course_incomplete"
                ) from exc
            if getattr(exc, "code", None) == "P0001" and message == "course_not_found":
                await jobs.update_progress(
                    db, job_id, status="done", progress={"stage": "finishing", "step": 0, "total_steps": 0}
                )
                await _release(db, slot)
                return {"state": "skipped", "reason": "course_deleted"}
            raise
        _, total = await _counts(db, user_id, course_id)
        await jobs.update_progress(
            db,
            job_id,
            status="done",
            progress={"stage": "finishing", "step": total, "total_steps": total, "message": "Your course is ready"},
        )
        await _release(db, slot)
        return {"state": "ready"}

    changed = bool(
        (await db.rpc("fail_course", {"p_user": user_id, "p_course": course_id, "p_error": error_code}).execute()).data
    )
    if changed:  # only the transition refunds, so a repeated call refunds once
        created = datetime.fromisoformat(str(job["created_at"]))
        await limits.refund(
            db, course_charge_items(cfg, user_id, created if created.tzinfo else created.replace(tzinfo=UTC))
        )
    done, total = await _counts(db, user_id, course_id)
    await jobs.update_progress(
        db,
        job_id,
        status="failed",
        error_code=error_code,
        progress={"stage": "finishing", "step": done, "total_steps": total, "message": "Generation stopped"},
    )
    await _release(db, slot)
    return {"state": "failed", "refunded": changed}


@step("course-finish")
async def course_finish(db: AsyncClient, cfg: Settings, ai: Gemini, payload: dict[str, Any]) -> dict[str, Any]:
    job_id, user_id, course_id = _ids(payload, "job_id", "user_id", "course_id")
    outcome = payload.get("outcome")
    if outcome not in ("done", "failed"):
        raise AppError(422, "validation_error", "The step payload field 'outcome' must be 'done' or 'failed'.")
    code = str(payload.get("error_code") or "internal_error")[:60]
    return await _guarded(db, job_id, _finish(db, cfg, job_id, user_id, course_id, str(outcome), code))
