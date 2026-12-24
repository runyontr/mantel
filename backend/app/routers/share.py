import re
from urllib.parse import urlsplit

from fastapi import APIRouter, BackgroundTasks, Depends, Form
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..services import recipes as recipe_service
from ..services.safe_fetch import FetchRefused

# Not under /api: this is the page Android's share menu opens (share_target in
# frontend/public/manifest.webmanifest).
router = APIRouter(tags=["recipes"])

MAX_URL_CHARS = 2000  # as in POST /api/recipes
_LINK = re.compile(r"https?://[^\s<>\"“”]+", re.I)


def _trimmed(link: str) -> str:
    """Drops what belongs to the sentence around a link: "(see https://example.com/x)." """
    while link and (
        link[-1] in ".,;:!?'’*"
        or (link[-1] == ")" and "(" not in link)
        or (link[-1] == "]" and "[" not in link)
    ):
        link = link[:-1]
    return link


def shared_url(url: str, text: str, title: str) -> str | None:
    """The first web link in what was shared. Keep in step with sharedUrl.ts, which does the
    same for shares that arrive in the address."""
    for field in (url, text, title):
        for match in _LINK.findall(field):
            link = _trimmed(match)
            try:
                if urlsplit(link).hostname:
                    return link
            except ValueError:
                continue
    return None


@router.post("/recipes/share", include_in_schema=False)
def receive_share(
    background: BackgroundTasks,
    title: str = Form(""),
    text: str = Form(""),
    url: str = Form(""),
    db: Session = Depends(get_db),
):
    """Save what a phone shared, then send it to a page that shows the result.

    A POST so that what people share stays out of addresses, browser history and the access
    log. For the same reason the redirect only ever carries an id or a fixed word."""
    # Cut rather than refused: an error from here would leave the phone on a page of JSON.
    title, text, url = (field[: recipe_service.MAX_TEXT_CHARS] for field in (title, text, url))
    link = shared_url(url, text, title)
    if link is None:
        if not (text.strip() or title.strip()):
            return _see("/recipes/share?error=nolink")
        return _see(f"/recipes/{recipe_service.save_text(db, title=title, text=text).id}")
    if len(link) > MAX_URL_CHARS:
        return _see("/recipes/share?error=refused")
    try:
        row, _, needs_fetch = recipe_service.save_link(db, link)
    except FetchRefused:
        return _see("/recipes/share?error=refused")
    recipe_id = row.id
    if needs_fetch:
        background.add_task(recipe_service.ingest_in_background, recipe_id)
    # As in POST /api/recipes: don't hold a connection for as long as the site takes.
    db.close()
    return _see(f"/recipes/share?id={recipe_id}")


def _see(path: str) -> RedirectResponse:
    # 303 turns the POST into a GET, so reloading the page doesn't share again.
    return RedirectResponse(path, status_code=303)
