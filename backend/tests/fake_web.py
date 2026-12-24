"""The web, for recipe tests: an httpx.MockTransport serving the pages in fixtures/recipes,
so fetching, parsing and saving all run for real. Use it through the `web` fixture."""

from pathlib import Path

import httpx

FIXTURES = Path(__file__).parent / "fixtures" / "recipes"


class Web:
    """Paths to fixture names, statuses or callables. `calls` lists the pages asked for."""

    def __init__(self):
        self.pages = {}
        self.calls = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.calls.append(path)
        page = self.pages.get(path, 404)
        if callable(page):
            page = page()
        if isinstance(page, int):
            return httpx.Response(page)
        if isinstance(page, bytes):
            return httpx.Response(200, content=page, headers={"content-type": "image/png"})
        return httpx.Response(200, html=(FIXTURES / f"{page}.html").read_text("utf-8"))

    @property
    def transport(self):
        return httpx.MockTransport(self.handle)
