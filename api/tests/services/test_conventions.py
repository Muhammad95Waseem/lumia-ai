"""House rules of Agent 3's files, checked on the syntax tree: thin routers, no print or os.environ, no bare except,
no user text in log calls (PRD AI-5, TD 12), no hard-coded Gemini model names, services never import routers."""

from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MINE = [
    "app/routers/chat.py",
    "app/routers/courses.py",
    "app/routers/insights.py",
    "app/services/chat.py",
    "app/services/courses.py",
    "app/services/analysis.py",
    "app/services/insights.py",
    "app/steps/courses.py",
    "app/steps/insights.py",
    "app/prompts/chat.py",
    "app/prompts/course.py",
    "app/prompts/insights.py",
    "app/ai_schemas/chat.py",
    "app/ai_schemas/course.py",
    "app/ai_schemas/insights.py",
]
USER_TEXT = {"content", "topic", "goals", "text", "prompt", "summary", "markdown", "answers", "message", "level"}


def trees() -> dict[str, ast.Module]:
    return {p: ast.parse((ROOT / p).read_text()) for p in MINE if (ROOT / p).exists()}


def imports(tree: ast.Module) -> set[str]:
    """Runtime imports only: names imported under `if TYPE_CHECKING:` are for annotations and do not count."""
    out: set[str] = set()

    def visit(nodes: list[ast.stmt]) -> None:
        for n in nodes:
            if isinstance(n, ast.If) and isinstance(n.test, ast.Name) and n.test.id == "TYPE_CHECKING":
                continue
            if isinstance(n, ast.Import):
                out.update(a.name for a in n.names)
            elif isinstance(n, ast.ImportFrom) and n.module:
                out.add(n.module)
                out.update(f"{n.module}.{a.name}" for a in n.names)
            for field in ("body", "orelse", "finalbody", "handlers"):
                inner = getattr(n, field, None)
                if isinstance(inner, list):
                    visit(
                        [x for x in inner if isinstance(x, ast.stmt)]
                        + [b for h in inner if isinstance(h, ast.ExceptHandler) for b in h.body]
                    )

    visit(tree.body)
    return out


def test_every_file_is_present_and_uses_postponed_annotations() -> None:
    t = trees()
    assert set(t) == set(MINE)
    for path, tree in t.items():
        assert any(isinstance(n, ast.ImportFrom) and n.module == "__future__" for n in tree.body), path


def test_no_print_no_environ_no_bare_except_no_model_names() -> None:
    for path, tree in trees().items():
        src = (ROOT / path).read_text()
        for n in ast.walk(tree):
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name):
                assert n.func.id != "print", path
            if isinstance(n, ast.ExceptHandler):
                assert n.type is not None, f"{path}: bare except"
            if isinstance(n, ast.Attribute) and n.attr in {"environ", "getenv"}:
                raise AssertionError(f"{path}: reads the environment directly (use Settings)")
        assert "gemini-" not in src and "gemini_2" not in src, f"{path}: model names live in Settings"


def test_no_user_text_reaches_a_log_call() -> None:
    for path, tree in trees().items():
        for n in ast.walk(tree):
            if not (
                isinstance(n, ast.Call)
                and isinstance(n.func, ast.Attribute)
                and isinstance(n.func.value, ast.Name)
                and n.func.value.id in {"log", "logger", "logging"}
            ):
                continue
            names = {
                x.id for a in (*n.args, *(k.value for k in n.keywords)) for x in ast.walk(a) if isinstance(x, ast.Name)
            }
            attrs = {
                x.attr
                for a in (*n.args, *(k.value for k in n.keywords))
                for x in ast.walk(a)
                if isinstance(x, ast.Attribute)
            }
            assert not (names | attrs) & USER_TEXT, f"{path}:{n.lineno} logs user text"


def test_layering() -> None:
    for path, tree in trees().items():
        found = imports(tree)
        if path.startswith(("app/services", "app/steps", "app/prompts", "app/ai_schemas")):
            assert not any(m.startswith("app.routers") for m in found), f"{path} imports a router"
        if path.startswith("app/routers"):
            assert not any(m.startswith(("supabase", "google", "app.gemini")) for m in found), f"{path} is not thin"
        if path.startswith(("app/prompts", "app/ai_schemas", "app/services/analysis")):
            assert not any(m.startswith(("supabase", "google")) for m in found), f"{path} must stay pure"
