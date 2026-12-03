"""Subjects, topics and reminders: the dashboard writes (PRD 6.7). Reads happen in the browser through RLS."""

from typing import Any, cast
from uuid import UUID

from fastapi import APIRouter, Response
from postgrest.exceptions import APIError
from postgrest.types import CountMethod
from supabase import AsyncClient

from app.deps import Db, User
from app.errors import AppError
from app.schemas.dashboard import (
    ReminderCreate,
    ReminderUpdate,
    ReminderView,
    SubjectCreate,
    SubjectUpdate,
    SubjectView,
    TopicCreate,
    TopicUpdate,
    TopicView,
)

router = APIRouter()

MAX_SUBJECTS, MAX_TOPICS_PER_SUBJECT, MAX_REMINDERS = 20, 30, 200  # DAT-4
NAME_MAX = 100
UNIQUE_VIOLATION, CHECK_VIOLATION = "23505", "23514"
SUBJECT_COLUMNS = "id,name,created_at,updated_at"
TOPIC_COLUMNS = "id,subject_id,name,status"
REMINDER_COLUMNS = "id,type,title,assigned_date,deadline,subject_id,completed,created_at,updated_at"
NON_NULLABLE_REMINDER_FIELDS = ("type", "title", "assigned_date", "deadline", "completed")


def _invalid(field: str, message: str) -> AppError:
    return AppError(422, "validation_error", "The request is not valid.", fields=[{"field": field, "message": message}])


def _limit_reached(what: str, limit: int) -> AppError:
    return AppError(
        422,
        "validation_error",
        f"You can have at most {limit} {what}.",
        fields=[{"field": "body", "message": f"At most {limit} {what}."}],
        limit=limit,
    )


def _name(raw: str, field: str = "name") -> str:
    name = raw.strip()
    if not name:
        raise _invalid(field, "Must not be empty.")
    if len(name) > NAME_MAX:
        raise _invalid(field, f"Must be at most {NAME_MAX} characters.")
    return name


def _pick(row: dict[str, Any], columns: str) -> dict[str, Any]:
    return {c: row[c] for c in columns.split(",")}


async def _count(db: AsyncClient, table: str, **where: str) -> int:
    query = db.table(table).select("id", count=CountMethod.exact, head=True)
    for column, value in where.items():
        query = query.eq(column, value)
    return int((await query.execute()).count or 0)


async def _subject_view(db: AsyncClient, user_id: str, subject_id: str) -> SubjectView:
    res = await db.table("subjects").select(SUBJECT_COLUMNS).eq("id", subject_id).eq("user_id", user_id).execute()
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise AppError(404, "not_found", "Subject not found.")
    topics = (
        await db.table("subject_topics")
        .select(TOPIC_COLUMNS)
        .eq("subject_id", subject_id)
        .eq("user_id", user_id)
        .order("name")
        .execute()
    )
    return SubjectView(
        **_pick(rows[0], SUBJECT_COLUMNS), topics=[TopicView(**t) for t in cast(list[dict[str, Any]], topics.data)]
    )


def _clean_topics(topics: list[str]) -> list[str]:
    seen: set[str] = set()
    cleaned: list[str] = []
    for i, raw in enumerate(topics):
        if not raw.strip():
            continue  # an empty row of the form is not a topic
        topic = _name(raw, f"topics.{i}")
        if topic.lower() in seen:
            raise _invalid(f"topics.{i}", "This topic is already in the list.")
        seen.add(topic.lower())
        cleaned.append(topic)
    return cleaned


# ---------------------------------------------------------------- subjects
@router.post("/api/v1/subjects", status_code=201)
async def create_subject(body: SubjectCreate, user: User, db: Db) -> SubjectView:
    name, topics = _name(body.name), _clean_topics(body.topics)
    if await _count(db, "subjects", user_id=user.id) >= MAX_SUBJECTS:
        raise _limit_reached("subjects", MAX_SUBJECTS)
    try:
        res = await db.rpc(
            "create_subject_with_topics", {"p_user": user.id, "p_name": name, "p_topics": topics}
        ).execute()
    except APIError as exc:
        if exc.code == UNIQUE_VIOLATION:
            raise _invalid("name", "You already have a subject with this name.") from None
        raise
    return await _subject_view(db, user.id, str(res.data))


@router.patch("/api/v1/subjects/{subject_id}")
async def rename_subject(subject_id: UUID, body: SubjectUpdate, user: User, db: Db) -> SubjectView:
    name = _name(body.name)
    try:
        res = (
            await db.table("subjects").update({"name": name}).eq("id", str(subject_id)).eq("user_id", user.id).execute()
        )
    except APIError as exc:
        if exc.code == UNIQUE_VIOLATION:
            raise _invalid("name", "You already have a subject with this name.") from None
        raise
    if not res.data:
        raise AppError(404, "not_found", "Subject not found.")
    return await _subject_view(db, user.id, str(subject_id))


@router.delete("/api/v1/subjects/{subject_id}", status_code=204, response_class=Response)
async def delete_subject(subject_id: UUID, user: User, db: Db) -> None:
    """Topics and evidence go with the subject; reminders stay with subject_id null (foreign key, PRD 7.3)."""
    res = await db.table("subjects").delete().eq("id", str(subject_id)).eq("user_id", user.id).execute()
    if not res.data:
        raise AppError(404, "not_found", "Subject not found.")


# ------------------------------------------------------------------ topics
@router.post("/api/v1/subjects/{subject_id}/topics", status_code=201)
async def add_topic(subject_id: UUID, body: TopicCreate, user: User, db: Db) -> TopicView:
    name = _name(body.name)
    await _subject_view(db, user.id, str(subject_id))  # 404 when the subject is missing or not the caller's
    if await _count(db, "subject_topics", subject_id=str(subject_id), user_id=user.id) >= MAX_TOPICS_PER_SUBJECT:
        raise _limit_reached("topics in a subject", MAX_TOPICS_PER_SUBJECT)
    try:
        res = (
            await db.table("subject_topics")
            .insert({"subject_id": str(subject_id), "user_id": user.id, "name": name})
            .execute()
        )
    except APIError as exc:
        if exc.code == UNIQUE_VIOLATION:
            raise _invalid("name", "This topic is already in the subject.") from None
        raise
    return TopicView(**_pick(cast(list[dict[str, Any]], res.data)[0], TOPIC_COLUMNS))


@router.patch("/api/v1/subjects/{subject_id}/topics/{topic_id}")
async def rename_topic(subject_id: UUID, topic_id: UUID, body: TopicUpdate, user: User, db: Db) -> TopicView:
    name = _name(body.name)
    try:
        res = (
            await db.table("subject_topics")
            .update({"name": name})
            .eq("id", str(topic_id))
            .eq("subject_id", str(subject_id))
            .eq("user_id", user.id)
            .execute()
        )
    except APIError as exc:
        if exc.code == UNIQUE_VIOLATION:
            raise _invalid("name", "This topic is already in the subject.") from None
        raise
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise AppError(404, "not_found", "Topic not found.")
    return TopicView(**_pick(rows[0], TOPIC_COLUMNS))


@router.delete("/api/v1/subjects/{subject_id}/topics/{topic_id}", status_code=204, response_class=Response)
async def remove_topic(subject_id: UUID, topic_id: UUID, user: User, db: Db) -> None:
    res = (
        await db.table("subject_topics")
        .delete()
        .eq("id", str(topic_id))
        .eq("subject_id", str(subject_id))
        .eq("user_id", user.id)
        .execute()
    )
    if not res.data:
        raise AppError(404, "not_found", "Topic not found.")


# --------------------------------------------------------------- reminders
async def _require_own_subject(db: AsyncClient, user_id: str, subject_id: str | None) -> str | None:
    if subject_id is None:
        return None  # "Other" (DSH-M3)
    try:
        sid = str(UUID(subject_id))
    except ValueError:
        raise _invalid("subject_id", "Not a valid subject id.") from None
    res = await db.table("subjects").select("id").eq("id", sid).eq("user_id", user_id).execute()
    if not res.data:
        raise AppError(404, "not_found", "Subject not found.")
    return sid


def _reminder_title(raw: str) -> str:
    title = raw.strip()
    if not title:
        raise _invalid("title", "Must not be empty.")
    return title


def _reminder_error(exc: APIError) -> AppError | None:
    if exc.code == CHECK_VIOLATION:
        return _invalid("deadline", "The deadline must not be earlier than the assigned date.")
    return None


@router.post("/api/v1/reminders", status_code=201)
async def create_reminder(body: ReminderCreate, user: User, db: Db) -> ReminderView:
    title = _reminder_title(body.title)
    subject_id = await _require_own_subject(db, user.id, body.subject_id)
    if await _count(db, "reminders", user_id=user.id) >= MAX_REMINDERS:
        raise _limit_reached("reminders", MAX_REMINDERS)
    row = {
        "user_id": user.id,
        "type": body.type,
        "title": title,
        "assigned_date": body.assigned_date.isoformat(),
        "deadline": body.deadline.isoformat(),
        "subject_id": subject_id,
    }
    try:
        res = await db.table("reminders").insert(row).execute()
    except APIError as exc:
        raise (_reminder_error(exc) or exc) from None
    return ReminderView(**_pick(cast(list[dict[str, Any]], res.data)[0], REMINDER_COLUMNS))


@router.patch("/api/v1/reminders/{reminder_id}")
async def update_reminder(reminder_id: UUID, body: ReminderUpdate, user: User, db: Db) -> ReminderView:
    given = body.model_fields_set
    if not given:
        raise _invalid("body", "Nothing to update.")
    for field in NON_NULLABLE_REMINDER_FIELDS:
        if field in given and getattr(body, field) is None:
            raise _invalid(field, "Must not be null.")
    current_res = (
        await db.table("reminders").select(REMINDER_COLUMNS).eq("id", str(reminder_id)).eq("user_id", user.id).execute()
    )
    current = cast(list[dict[str, Any]], current_res.data)
    if not current:
        raise AppError(404, "not_found", "Reminder not found.")

    changes: dict[str, Any] = {}
    for field in ("type", "completed"):
        if field in given:
            changes[field] = getattr(body, field)
    if "title" in given and body.title is not None:
        changes["title"] = _reminder_title(body.title)
    for field in ("assigned_date", "deadline"):
        if field in given and (value := getattr(body, field)) is not None:
            changes[field] = value.isoformat()
    if "subject_id" in given:
        changes["subject_id"] = await _require_own_subject(db, user.id, body.subject_id)
    if str(changes.get("deadline", current[0]["deadline"])) < str(
        changes.get("assigned_date", current[0]["assigned_date"])
    ):
        raise _invalid("deadline", "The deadline must not be earlier than the assigned date.")
    try:
        res = await db.table("reminders").update(changes).eq("id", str(reminder_id)).eq("user_id", user.id).execute()
    except APIError as exc:
        raise (_reminder_error(exc) or exc) from None
    return ReminderView(**_pick(cast(list[dict[str, Any]], res.data)[0], REMINDER_COLUMNS))


@router.delete("/api/v1/reminders/{reminder_id}", status_code=204, response_class=Response)
async def delete_reminder(reminder_id: UUID, user: User, db: Db) -> None:
    res = await db.table("reminders").delete().eq("id", str(reminder_id)).eq("user_id", user.id).execute()
    if not res.data:
        raise AppError(404, "not_found", "Reminder not found.")
