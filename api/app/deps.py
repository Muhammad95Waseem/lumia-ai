"""Shared FastAPI dependencies (Contract 5.1) and the guarded module loader."""

import importlib
import logging
from types import ModuleType
from typing import Annotated, cast

from fastapi import Depends, Request
from supabase import AsyncClient

from app import auth
from app.config import Settings, get_settings
from app.gemini import Gemini

log = logging.getLogger("lumia")


def get_db(request: Request) -> AsyncClient:
    return cast(AsyncClient, request.app.state.db)


def get_gemini(request: Request) -> Gemini:
    return cast(Gemini, request.app.state.gemini)


Db = Annotated[AsyncClient, Depends(get_db)]  # the one Supabase client (secret key), created in lifespan
Cfg = Annotated[Settings, Depends(get_settings)]
Ai = Annotated[Gemini, Depends(get_gemini)]  # app.state.gemini, created in lifespan
User = auth.User  # verified CurrentUser(id, email)


def import_optional(module_name: str) -> ModuleType | None:
    """Import a module that another agent may not have delivered yet (Contract 5.1).

    Only a ModuleNotFoundError for that very module is skipped; an error inside an existing module is raised."""
    try:
        return importlib.import_module(module_name)
    except ModuleNotFoundError as exc:
        if exc.name != module_name:
            raise
        log.warning("optional module missing, skipped", extra={"missing_module": module_name})
        return None
