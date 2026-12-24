import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .bootstrap import ensure_defaults
from .config import get_settings
from .db import SessionLocal, engine
from .errors import register_error_handlers
from .routers import (
    accounts,
    calendars,
    dashboard,
    dinners,
    events,
    feeds,
    lists,
    meta,
    photos,
    recipes,
    review,
    share,
    sync,
    users,
    wall,
    weather,
)
from .routers import (
    settings as settings_router,
)
from .schema_sync import sync as sync_schema
from .services import scheduler
from .services.recipes import fail_orphaned_fetches

settings = get_settings()

def static_file(static_dir: Path, full_path: str) -> Path | None:
    """The built file `full_path` names, or None. Only ever a regular file inside
    `static_dir`; anything else falls back to index.html."""
    if not full_path:
        return None
    root = static_dir.resolve()
    try:
        candidate = (root / full_path).resolve()
    except (OSError, ValueError):  # e.g. an embedded NUL byte
        return None
    if not candidate.is_relative_to(root) or not candidate.is_file():
        return None
    return candidate


STATIC_DIR = next(
    (
        p
        for p in (Path("/app/static"), Path(__file__).resolve().parents[2] / "frontend" / "dist")
        if p.is_dir()
    ),
    None,
)


def _worth_logging(record: logging.LogRecord) -> bool:
    """The wall asks what it is showing every second, which would bury the access log."""
    # uvicorn's arguments: client address, method, path with query, HTTP version, status.
    args = record.args
    if not isinstance(args, tuple) or len(args) < 3:
        return True
    return str(args[2]).partition("?")[0] != "/api/wall/now"


# uvicorn sets its logging up before it imports this module, so this is not overwritten.
logging.getLogger("uvicorn.access").addFilter(_worth_logging)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Creates missing tables AND adds columns added by a newer release, so
    # `git pull && ./run.sh` upgrades an existing database instead of 500ing.
    sync_schema(engine)
    with SessionLocal() as db:
        ensure_defaults(db)
        fail_orphaned_fetches(db)
    tasks = scheduler.start(asyncio.get_running_loop())
    try:
        yield
    finally:
        await scheduler.stop(tasks)


app = FastAPI(
    title="Family Calendar API",
    version=settings.version,
    description=(
        "Self-hosted family calendar. No authentication: this API is designed to run on a "
        "trusted home network. Every feature in the UI is backed by an endpoint here, so "
        "external tools and AI agents can do anything the app can do.\n\n"
        "See `/api/ai-guide` for a task-oriented guide written for LLM agents."
    ),
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_error_handlers(app)

app.include_router(meta.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(calendars.router, prefix="/api")
app.include_router(events.router, prefix="/api")
app.include_router(settings_router.router, prefix="/api")
app.include_router(accounts.router, prefix="/api")
app.include_router(sync.router, prefix="/api")
app.include_router(dashboard.router, prefix="/api")
app.include_router(photos.router, prefix="/api")
app.include_router(weather.router, prefix="/api")
app.include_router(lists.router, prefix="/api")
app.include_router(dinners.router, prefix="/api")
app.include_router(recipes.router, prefix="/api")
app.include_router(wall.router, prefix="/api")
app.include_router(review.router, prefix="/api")
app.include_router(feeds.router, prefix="/api")
app.include_router(share.router)  # a page address, so no /api; must come before the SPA's


if STATIC_DIR:
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa(full_path: str):
        """SPA fallback. index.html is served no-cache so a redeployed build is picked up
        immediately; Vite's content-hashed assets are safe to cache forever."""
        if full_path.startswith("api/"):
            return JSONResponse(
                status_code=404,
                content={"error": {"code": "not_found", "message": "Unknown API route"}},
            )
        candidate = static_file(STATIC_DIR, full_path)
        if candidate is not None:
            return FileResponse(candidate)
        return FileResponse(
            STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache, must-revalidate"}
        )
