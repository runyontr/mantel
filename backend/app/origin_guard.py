"""Which browser pages may change data, and which host names the server answers to.

Mantel has no login, so the browser's own signals decide. A write (POST, PUT, PATCH, DELETE)
from a browser is accepted only from the app's own pages. Requests that carry no browser
signals at all (scripts, other services, the health check) are left alone. Reads are not
checked here: CORS already keeps another site's page from reading the answers.
"""

import logging
from urllib.parse import urlsplit

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .config import Settings

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

log = logging.getLogger(__name__)


def _origin_of(url: str) -> str:
    parts = urlsplit(url.strip())
    return f"{parts.scheme}://{parts.netloc}".lower() if parts.scheme and parts.netloc else ""


def allowed_origins(settings: Settings) -> list[str]:
    """The app's own address, plus CORS_ORIGINS. "*" in CORS_ORIGINS allows every page."""
    extra = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
    if "*" in extra:
        return ["*"]
    origins = [_origin_of(settings.public_base_url)] + [_origin_of(o) for o in extra]
    if urlsplit(settings.public_base_url).hostname in ("localhost", "127.0.0.1"):
        origins.append("http://localhost:5173")  # the Vite dev server (`npm run dev`)
    return sorted({o for o in origins if o})


def browser_write_allowed(origin: str | None, fetch_site: str | None, origins: list[str]) -> bool:
    """Whether a write may go ahead, from its Origin and Sec-Fetch-Site headers."""
    if "*" in origins:
        return True
    if origin and origin != "null":
        return origin.lower() in origins
    if origin == "null":
        # Sent for navigations the browser itself starts, such as a phone's share sheet
        # posting to the installed app. Only trusted when the browser says nobody else did.
        return fetch_site == "none"
    # No Origin at all: a script or another service, unless a browser says otherwise.
    return fetch_site in (None, "none", "same-origin")


class OriginGuard:
    def __init__(self, app: ASGIApp, origins: list[str]) -> None:
        self.app = app
        self.origins = origins

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] not in SAFE_METHODS:
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
            if not browser_write_allowed(headers.get("origin"), headers.get("sec-fetch-site"), self.origins):
                log.warning(
                    "refused a browser write: %s %s origin=%r sec-fetch-site=%r",
                    scope["method"], scope["path"], headers.get("origin"), headers.get("sec-fetch-site"),
                )
                response = JSONResponse(
                    status_code=403,
                    content={"error": {"code": "forbidden", "message": "Changes are only accepted from this app's own pages."}},
                )
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)


def install(app: FastAPI, settings: Settings) -> None:
    """CORS, the write check, and (when ALLOWED_HOSTS is set) the host name check."""
    origins = allowed_origins(settings)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(OriginGuard, origins=origins)
    hosts = [h.strip() for h in settings.allowed_hosts.split(",") if h.strip()]
    if hosts and "*" not in hosts:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)
