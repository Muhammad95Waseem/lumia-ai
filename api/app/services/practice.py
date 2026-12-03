"""Authoring and generation of quizzes and coding tasks (Contract 5.5; PRD QZ-1..3, SBX-1..3, SBX-5, EPH-2).

`author_*` generate, validate and return the authored model; they never persist and never charge an allowance
(the caller charges and refunds). `generate_*` author, then replace the caller's active session atomically.
Every Gemini call runs inside `gemini_slot`. Nothing the model wrote is logged.
"""

from __future__ import annotations

import ast
import difflib
import sys
from collections import Counter
from datetime import UTC, datetime
from typing import Any

from supabase import AsyncClient

from app import sandbox
from app.ai_schemas.quiz import GenQuestion, GenQuiz, VerifyQuiz
from app.ai_schemas.task import GenTask
from app.config import Settings
from app.errors import AppError
from app.gemini import Gemini
from app.judge import HiddenTest, JudgeResult, clean_text, judge_tests
from app.prompts.quiz import QUIZ_AUTHOR_SYSTEM, QUIZ_VERIFY_SYSTEM, build_quiz_prompt, build_verify_prompt
from app.prompts.task import TASK_AUTHOR_SYSTEM, build_task_prompt
from app.schemas.common import ResourceRef
from app.services.authored import AuthoredQuestion, AuthoredQuiz, AuthoredTask, AuthoredTest
from app.services.practice_sessions import replace_session
from app.services.profile import learner_summary
from app.slots import gemini_slot

MIN_QUESTIONS = 3
MAX_QUESTIONS = 50
BATCH_SIZE = 10  # questions per Gemini call: 50 questions would not fit the 4,096-token output limit
MAX_REGENERATIONS = 2  # SBX-2 for tasks; the same bound for questions that fail verification
GENERATE_TOKENS = 4096
VERIFY_TOKENS = 2048
SUPPORTED_LANGUAGES = ("python", "cpp", "java")
PYTHON_ALLOWED = frozenset(sys.stdlib_module_names) | {"numpy", "pandas"}  # SBX-5
SOLUTION_SIMILARITY = 0.9  # a starter this close to the reference solution gives the solution away
NOTE_LIMIT = 1800


def _invalid_output() -> AppError:
    return AppError(502, "ai_invalid_output", "The AI could not produce valid content. Please try again.")


def _same(text: str) -> str:
    return " ".join(text.lower().split())


# ---- quizzes ---------------------------------------------------------------------------------------------
async def _generate_questions(db: AsyncClient, ai: Gemini, user_id: str, *, prompt: str) -> GenQuiz:
    async with gemini_slot(db, user_id):
        return await ai.generate_json(
            GenQuiz, system=QUIZ_AUTHOR_SYSTEM, prompt=prompt, max_output_tokens=GENERATE_TOKENS
        )


async def _verify(db: AsyncClient, ai: Gemini, user_id: str, questions: list[GenQuestion]) -> list[bool]:
    """Independent pass (QZ-3): the reviewer never sees the key and must find exactly the author's option defensible."""
    prompt = build_verify_prompt([(q.prompt, q.option_texts()) for q in questions])
    async with gemini_slot(db, user_id):
        result = await ai.generate_json(
            VerifyQuiz, system=QUIZ_VERIFY_SYSTEM, prompt=prompt, max_output_tokens=VERIFY_TOKENS
        )
    by_number = {a.number: a for a in result.answers}
    verdicts = []
    for number, q in enumerate(questions, start=1):
        a = by_number.get(number)
        verdicts.append(a is not None and a.best == q.correct and set(a.defensible) == {q.correct})
    return verdicts


def _authored_question(q: GenQuestion) -> AuthoredQuestion:
    return AuthoredQuestion(
        prompt=q.prompt,
        options=q.option_texts(),
        correct_index="abcd".index(q.correct),
        explanation=q.explanation,
        topic=q.topic,
        qtype=q.qtype,
        difficulty=q.difficulty,
    )


async def author_quiz(
    db: AsyncClient,
    cfg: Settings,
    ai: Gemini,
    user_id: str,
    *,
    topic: str,
    context: str,
    count: int,
    difficulty: str | None,
) -> AuthoredQuiz:
    """`count` verified questions. Questions that fail verification or repeat one are regenerated at most twice."""
    if not MIN_QUESTIONS <= count <= MAX_QUESTIONS:
        message = f"Choose between {MIN_QUESTIONS} and {MAX_QUESTIONS} questions."
        field = {"field": "question_count", "message": message}
        raise AppError(422, "validation_error", "The request is not valid.", fields=[field])
    learner = (await learner_summary(db, user_id)).text
    good: list[GenQuestion] = []
    seen: set[str] = set()
    title: str | None = None
    regenerations_left = MAX_REGENERATIONS
    while len(good) < count:
        wanted = min(count - len(good), BATCH_SIZE)
        prompt = build_quiz_prompt(
            topic=topic,
            context=context,
            count=wanted,
            difficulty=difficulty,
            learner_summary=learner,
            avoid=[q.prompt for q in good],
        )
        generated = await _generate_questions(db, ai, user_id, prompt=prompt)
        title = title or generated.title
        batch = generated.questions[:wanted]
        fresh = [q for q in batch if _same(q.prompt) not in seen]
        verdicts = await _verify(db, ai, user_id, fresh) if fresh else []
        accepted = [q for q, ok in zip(fresh, verdicts, strict=True) if ok]
        for q in accepted:
            seen.add(_same(q.prompt))
        good.extend(accepted)
        if len(accepted) < wanted:  # too few, failed verification or repeated: one regeneration used
            if regenerations_left == 0:
                raise _invalid_output()
            regenerations_left -= 1
    return AuthoredQuiz(title=title or topic[:120], questions=[_authored_question(q) for q in good])


# ---- coding tasks ----------------------------------------------------------------------------------------
def _hidden_tests(task: GenTask) -> list[HiddenTest]:
    """Visible tests first; a tolerance of 0 means the default."""
    tests = [HiddenTest(t.input, t.expected, t.visible, t.compare, t.tolerance or None) for t in task.tests]
    return sorted(tests, key=lambda t: not t.visible)


def _python_problem(code: str, what: str) -> str | None:
    """Python needs no sandbox for syntax, and its imports must stay within the standard library, NumPy and pandas."""
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return f"The {what} is not valid Python."
    for node in ast.walk(tree):
        names = [a.name.split(".")[0] for a in node.names] if isinstance(node, ast.Import) else []
        if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names = [node.module.split(".")[0]]
        extra = [n for n in names if n not in PYTHON_ALLOWED]
        if extra:
            return f"The {what} imports {extra[0]}. Use only the standard library, numpy and pandas."
    return None


def _static_problem(task: GenTask, requested: str | None) -> str | None:
    if requested and task.language != requested:
        return f"The task must be written in {requested}, not {task.language}."
    if _same(task.starter_code) == _same(task.reference_solution) or (
        difflib.SequenceMatcher(None, task.starter_code, task.reference_solution).ratio() > SOLUTION_SIMILARITY
    ):
        return "The starter code is too close to the reference solution. It must not give the solution away."
    if task.language == "python":
        return _python_problem(task.reference_solution, "reference solution") or _python_problem(
            task.starter_code, "starter code"
        )
    return None


def _failure_note(result: JudgeResult) -> str:
    lines = [f"The reference solution did not pass its own tests (overall verdict: {result.overall})."]
    if result.compile_error:
        lines.append("Compiler output: " + result.compile_error[:600])
    for o in result.outcomes:
        if o.verdict != "passed":
            detail = f"test {o.index + 1}: {o.verdict}"
            detail += f", the program printed {o.actual[:120]!r}" if o.actual else ""
            detail += f", error text {o.stderr[:160]!r}" if o.stderr else ""
            lines.append(detail)
    return "\n".join(lines)[:NOTE_LIMIT]


async def _sandbox_problem(
    db: AsyncClient, cfg: Settings, user_id: str, task: GenTask, tests: list[HiddenTest]
) -> str | None:
    """Run the reference solution on every test (SBX-2). A platform failure propagates; it is never a task defect."""
    harness = await sandbox.run_tests(
        db, cfg, user_id, language=task.language, source=task.reference_solution, inputs=[t.input for t in tests]
    )
    result = judge_tests(tests, harness)
    if result.overall != "passed":
        return _failure_note(result)
    if task.language == "python":  # the starter was already checked statically
        return None
    starter = await sandbox.run_tests(
        db, cfg, user_id, language=task.language, source=task.starter_code, inputs=[tests[0].input]
    )
    if not starter["compile"]["ok"]:
        return "The starter code does not compile: " + clean_text(str(starter["compile"].get("output", "")), 600)
    return None


def _authored_task(task: GenTask, tests: list[HiddenTest]) -> AuthoredTask:
    return AuthoredTask(
        title=task.title,
        statement_md=task.statement_md,
        language=task.language,
        starter_code=task.starter_code,
        tests=[
            AuthoredTest(
                input=t.input, expected=t.expected, visible=t.visible, compare=t.compare, tolerance=t.tolerance
            )
            for t in tests
        ],
        reference_solution=task.reference_solution,
        topic=task.topic,
        difficulty=task.difficulty,
    )


async def author_task(
    db: AsyncClient,
    cfg: Settings,
    ai: Gemini,
    user_id: str,
    *,
    topic: str,
    context: str,
    language: str | None,
    difficulty: str | None,
) -> AuthoredTask:
    """A task whose reference solution passes every test in the sandbox. At most two regenerations (SBX-2)."""
    if language is not None and language not in SUPPORTED_LANGUAGES:
        raise AppError(422, "unsupported_language", "That language is not supported. Choose Python, C++ or Java.")
    learner = (await learner_summary(db, user_id)).text
    note = ""
    for _ in range(1 + MAX_REGENERATIONS):
        prompt = build_task_prompt(
            topic=topic,
            context=context,
            language=language,
            difficulty=difficulty,
            learner_summary=learner,
            retry_note=note,
        )
        async with gemini_slot(db, user_id):
            task = await ai.generate_json(
                GenTask, system=TASK_AUTHOR_SYSTEM, prompt=prompt, max_output_tokens=GENERATE_TOKENS
            )
        tests = _hidden_tests(task)
        problem = _static_problem(task, language) or await _sandbox_problem(db, cfg, user_id, task, tests)
        if problem is None:
            return _authored_task(task, tests)
        note = problem
    raise _invalid_output()


# ---- generation: author, then replace the active session -------------------------------------------------
def _most_common(values: list[str]) -> str | None:
    return Counter(values).most_common(1)[0][0] if values else None


async def generate_quiz(
    db: AsyncClient,
    cfg: Settings,
    ai: Gemini,
    user_id: str,
    *,
    topic: str,
    context: str,
    count: int,
    difficulty: str | None,
    source_session_id: str,
) -> ResourceRef:
    quiz = await author_quiz(db, cfg, ai, user_id, topic=topic, context=context, count=count, difficulty=difficulty)
    payload: dict[str, Any] = {
        "source_session_id": source_session_id,  # chat deletion removes sessions made from that chat (PRD 7.3)
        "topic": topic,
        "title": quiz.title,
        "difficulty": difficulty,
        "started_at": datetime.now(UTC).isoformat(),
        "questions": [
            {
                "id": f"q{i}",
                "prompt": q.prompt,
                "options": q.options,
                "correct_index": q.correct_index,
                "explanation": q.explanation,
                "topic": q.topic,
                "qtype": q.qtype,
                "difficulty": q.difficulty,
            }
            for i, q in enumerate(quiz.questions, start=1)
        ],
    }
    session_id = await replace_session(db, user_id, "quiz", payload)
    summary = {
        "question_count": len(quiz.questions),
        "difficulty": difficulty or _most_common([q.difficulty for q in quiz.questions]),
        "topic": topic[:80],
    }
    return ResourceRef(ref_id=session_id, kind="quiz", title=quiz.title, summary=summary)


async def generate_task(
    db: AsyncClient,
    cfg: Settings,
    ai: Gemini,
    user_id: str,
    *,
    topic: str,
    context: str,
    language: str | None,
    difficulty: str | None,
    source_session_id: str,
) -> ResourceRef:
    task = await author_task(
        db, cfg, ai, user_id, topic=topic, context=context, language=language, difficulty=difficulty
    )
    payload: dict[str, Any] = {
        "source_session_id": source_session_id,
        "title": task.title,
        "statement_md": task.statement_md,
        "language": task.language,
        "starter_code": task.starter_code,
        "tests": [t.model_dump() for t in task.tests],
        "reference_solution": task.reference_solution,
        "topic": task.topic,
        "difficulty": task.difficulty,
    }
    session_id = await replace_session(db, user_id, "task", payload)
    summary = {"language": task.language, "difficulty": task.difficulty, "topic": task.topic}
    return ResourceRef(ref_id=session_id, kind="task", title=task.title, summary=summary)
