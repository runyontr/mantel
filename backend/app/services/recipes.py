"""Saving recipes: one row per dish, however many times and ways its link is shared.

A link is saved in two parts. The request stores a `fetching` row and answers at once, then
`ingest` fills it in from the page in the background. Between the two a person may type the
recipe in, delete it, or share the link again, so every background write first *claims* the
row with a conditional UPDATE. In SQLite that also takes the write lock, so what is read
after it cannot change before the commit.
"""

import logging
import re
from datetime import datetime, timedelta
from urllib.parse import unquote_plus, urlsplit, urlunsplit

import anyio
import httpx
from sqlalchemy import and_, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import Dinner, Recipe, WallNow
from ..timeutil import utcnow_naive
from . import photos, safe_fetch
from .recipe_parse import MAX_TEXT_CHARS, ParsedPage, parse_page

log = logging.getLogger(__name__)

FETCHING, READY, NEEDS_PARSING, FAILED = "fetching", "ready", "needs_parsing", "failed"
# Longer than a fetch can take, so a row still `fetching` after this was orphaned by a restart.
STALE_FETCH = timedelta(seconds=60)
# At startup, how old a fetch must be to be called off.
ORPHANED_FETCH = timedelta(minutes=2)
# How long the wall stays on a recipe after it was shown or last touched.
WALL_AWAKE = timedelta(hours=2)
MAX_FETCHES = 4
_fetch_slots = anyio.CapacityLimiter(MAX_FETCHES)

_TRACKING = re.compile(r"^(utm_.*|fbclid|gclid)$", re.I)
_HOST_PREFIX = re.compile(r"^(?:(?:www|m|amp)\.)+")
_META_CHARSET = re.compile(rb"<meta[^<>]{0,200}?charset\s*=\s*[\"']?([\w-]{1,40})", re.I)


def normalize_url(url: str) -> str:
    """The identity of a link: the same page shared from two apps gives the same string.
    For comparing only; `source_url` keeps the link as it was shared."""
    parts = urlsplit(str(httpx.URL(url.strip())))  # httpx lowercases the host
    host = parts.netloc.rpartition("@")[2]
    default = {"http": ":80", "https": ":443"}.get(parts.scheme)
    if default:
        host = host.removesuffix(default)
    query = "&".join(
        pair
        for pair in parts.query.split("&")
        if pair and not _TRACKING.match(unquote_plus(pair.partition("=")[0]))
    )
    return urlunsplit((parts.scheme, host, parts.path.rstrip("/"), query, ""))


def _bare_host(url: str) -> str:
    return _HOST_PREFIX.sub("", httpx.URL(url).host)


def trusted_canonical(canonical: str | None, page_url: str) -> str | None:
    """The page's canonical link as a key, or None when believing it could merge recipes that
    are different: some sites point every page's canonical at the homepage."""
    if not canonical:
        return None
    try:
        parsed = httpx.URL(canonical)
        if not parsed.path.strip("/") or _bare_host(canonical) != _bare_host(page_url):
            return None
        return normalize_url(canonical)
    except (httpx.InvalidURL, ValueError):
        return None


def resolve(db: Session, recipe_id: int) -> Recipe | None:
    """The recipe behind an id, following duplicates to the one that was kept."""
    row = db.get(Recipe, recipe_id)
    seen = set()
    while row is not None and row.merged_into_id is not None and row.id not in seen:
        seen.add(row.id)
        row = db.get(Recipe, row.merged_into_id)
    return row


def _by_url_key(db: Session, key: str) -> Recipe | None:
    row = db.scalar(select(Recipe).where(Recipe.url_key == key))
    return resolve(db, row.id) if row else None


def save_link(db: Session, url: str) -> tuple[Recipe, bool, bool]:
    """Returns (recipe, created, needs_fetch). Raises FetchRefused for a link we won't open."""
    url = url.strip()
    label = _bare_host(str(safe_fetch.check_url(url)))[:200]
    key = normalize_url(url)
    row = _by_url_key(db, key)
    if row is None:
        row = Recipe(
            status=FETCHING,
            title=label,
            site_name=label,
            source_url=url,
            url_key=key,
            ingredients=[],
            steps=[],
            fetch_started_at=utcnow_naive(),
        )
        db.add(row)
        try:
            db.commit()
            return row, True, True
        except IntegrityError:
            # The same link was shared twice at once and the other request got there first.
            db.rollback()
            row = _by_url_key(db, key)
            if row is None:
                raise
    return row, False, _restart_fetch(db, row)


def _restart_fetch(db: Session, row: Recipe) -> bool:
    """Sharing a link again is how a person retries it. True if this call should fetch."""
    if row.source_url is None or row.ingredients or row.steps:
        # Only a person puts these on a row that isn't ready. Don't fetch over their typing.
        return False
    now = utcnow_naive()
    # Conditional, so two people retrying at once start one fetch.
    claimed = db.execute(
        update(Recipe)
        .where(
            Recipe.id == row.id,
            or_(
                Recipe.status.in_((FAILED, NEEDS_PARSING)),
                and_(Recipe.status == FETCHING, Recipe.fetch_started_at < now - STALE_FETCH),
            ),
        )
        .values(status=FETCHING, fetch_started_at=now, error=None)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.commit()
    db.refresh(row)
    return claimed == 1


def save_typed(
    db: Session,
    *,
    title: str,
    ingredients: list[str],
    steps: list[dict],
    servings: int | None,
    source_url: str | None,
) -> tuple[Recipe, bool]:
    """Returns (recipe, created). What was typed is always kept: it completes a link that
    could not be read, and never replaces (or is dropped for) a recipe that is ready."""
    key = None
    if source_url:
        safe_fetch.check_url(source_url)  # it is shown as a link, so no javascript: URLs
        key = normalize_url(source_url)
    fields = {"title": title, "ingredients": ingredients, "steps": steps, "servings": servings}
    for _ in range(2):
        existing = _by_url_key(db, key) if key else None
        if existing is not None:
            claimed = claim(db, existing.id, Recipe.status != READY)
            if claimed is not None:
                for name, value in fields.items():
                    setattr(claimed, name, value)
                mark_ready(claimed)
                db.commit()
                return claimed, False
            key = None  # the link already belongs to a ready recipe; this is another version
        row = Recipe(status=READY, source_url=source_url, url_key=key, **fields)
        if source_url:
            row.site_name = _bare_host(source_url)[:200]
        db.add(row)
        try:
            db.commit()
            return row, True
        except IntegrityError:
            db.rollback()  # the link was shared at the same moment: go round and complete it
    raise RuntimeError("could not save the recipe")


def save_text(db: Session, *, title: str, text: str) -> Recipe:
    """Keep text that was shared without a link, for somebody to fill the recipe in from."""
    text = text.strip() or title.strip()
    row = Recipe(
        status=NEEDS_PARSING,
        title=(" ".join(title.split()) or text.splitlines()[0].strip())[:200],
        page_text=text[:MAX_TEXT_CHARS],
        ingredients=[],
        steps=[],
    )
    db.add(row)
    db.commit()
    return row


def fail_orphaned_fetches(db: Session) -> None:
    """For startup. A fetch lives in the process that started it, so after a restart nobody
    is reading these pages any more."""
    db.execute(
        update(Recipe)
        .where(
            Recipe.status == FETCHING,
            Recipe.fetch_started_at < utcnow_naive() - ORPHANED_FETCH,
        )
        .values(status=FAILED, error="The app restarted while reading this one. Try again.")
        .execution_options(synchronize_session=False)
    )
    db.commit()


def claim(db: Session, recipe_id: int, *conditions, touch: bool = True) -> Recipe | None:
    """Lock a recipe for writing if it still meets the conditions, and read it fresh.
    The caller commits. None means it changed or was deleted, and nothing is held.
    `touch=False` is for work that needs the lock but isn't an edit of the recipe."""
    db.rollback()
    claimed = db.execute(
        update(Recipe)
        .where(Recipe.id == recipe_id, Recipe.merged_into_id.is_(None), *conditions)
        .values(updated_at=utcnow_naive() if touch else Recipe.updated_at)
        .execution_options(synchronize_session=False)
    ).rowcount
    if not claimed:
        db.rollback()
        return None
    return db.get(Recipe, recipe_id, populate_existing=True)


def mark_ready(row: Recipe) -> None:
    row.status = READY
    row.error = None
    row.page_text = None  # only kept to help somebody fill the recipe in


def show_on_wall(db: Session, recipe_id: int) -> bool:
    """Put a recipe on the wall, from its first page. False if there is no such recipe."""
    now = utcnow_naive()
    # The update comes first because it takes the write lock: the recipe looked up after it
    # can't be deleted or merged before the commit.
    db.execute(
        update(WallNow)
        .where(WallNow.id == 1)
        .values(seq=WallNow.seq + 1, step=0, scale=1.0, awake_until=now + WALL_AWAKE)
        .execution_options(synchronize_session=False)
    )
    db.expire_all()
    recipe = resolve(db, recipe_id)
    if recipe is None:
        db.rollback()
        return False
    db.execute(
        update(WallNow)
        .where(WallNow.id == 1)
        .values(recipe_id=recipe.id)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return True


def _repoint(db: Session, recipe_id: int, to: int | None) -> None:
    """Move everything that links to a recipe by id. The caller holds the lock and commits."""
    for model in (Dinner, WallNow):
        db.execute(
            update(model)
            .where(model.recipe_id == recipe_id)
            .values(recipe_id=to)
            .execution_options(synchronize_session=False)
        )


def delete(db: Session, row: Recipe) -> None:
    """Remove a recipe, the duplicates that point at it, its image, and the links to it.
    A dinner planned from it keeps its text."""
    recipe_id = row.id
    # Locked first, so an image arriving right now is either seen here or refused there.
    row = claim(db, recipe_id)
    if row is None:
        return
    image = row.image_file
    for alias in db.scalars(select(Recipe).where(Recipe.merged_into_id == recipe_id)):
        db.delete(alias)
    # Not optional tidying: SQLite gives the next recipe this id.
    _repoint(db, recipe_id, None)
    db.delete(row)
    db.commit()
    if image:
        photos.delete_file(image)


# ------------------------------- background fetch -------------------------------


async def ingest_in_background(recipe_id: int) -> None:
    """`ingest`, at most a few at a time. Waiting for a turn happens here, on the event loop:
    a semaphore inside `ingest` would make each waiting link hold one of the threads that
    also answer the calendar's requests."""
    await anyio.to_thread.run_sync(ingest, recipe_id, limiter=_fetch_slots)


def ingest(recipe_id: int, transport: httpx.BaseTransport | None = None) -> None:
    """Fetch a `fetching` recipe's link and fill the row in. Runs after the response has been
    sent, so it reports through the row's status and never raises."""
    with SessionLocal() as db:
        row = db.get(Recipe, recipe_id)
        if row is None or row.status != FETCHING or not row.source_url:
            return
        url, started = row.source_url, row.fetch_started_at

    # No session is open here: the site may take its full 15 seconds.
    page: ParsedPage | None = None
    page_url, error = url, None
    try:
        fetched = safe_fetch.fetch(
            url,
            max_bytes=safe_fetch.MAX_PAGE_BYTES,
            accept="text/html,application/xhtml+xml;q=0.9",
            transport=transport,
        )
        page_url = fetched.final_url
        kind = fetched.content_type.partition(";")[0].strip().lower()
        if kind in ("", "text/html", "application/xhtml+xml"):
            page = parse_page(_decode(fetched), page_url)
        else:
            error = "That link isn't a web page."
    except safe_fetch.FetchError as exc:
        error = str(exc)
    except Exception:  # noqa: BLE001 -- the row must not be left saying "fetching"
        log.exception("Reading recipe %s failed", recipe_id)
        error = "Something went wrong while reading that page."

    try:
        with SessionLocal() as db:
            wants_image = _finish(db, recipe_id, started, page, page_url, error)
    except Exception:  # noqa: BLE001
        log.exception("Saving recipe %s failed", recipe_id)
        _give_up(recipe_id, started)
        return
    if wants_image and page and page.recipe and page.recipe.image_url:
        _save_image(recipe_id, started, page.recipe.image_url, transport)


def _give_up(recipe_id: int, started: datetime | None) -> None:
    """Saving went wrong: say so on the row, or it would read "fetching" for ever."""
    try:
        with SessionLocal() as db:  # the one that failed may not be usable any more
            row = claim(
                db, recipe_id, Recipe.status == FETCHING, Recipe.fetch_started_at == started
            )
            if row is not None:
                row.status = FAILED
                row.error = "Something went wrong while saving that recipe."
                db.commit()
    except Exception:  # noqa: BLE001
        log.exception("Marking recipe %s as failed did not work either", recipe_id)


def _finish(
    db: Session,
    recipe_id: int,
    started: datetime | None,
    page: ParsedPage | None,
    page_url: str,
    error: str | None,
) -> bool:
    """Write the outcome. True if this row was kept and is ready for its image."""
    # `started` identifies this attempt. Without it a slow first try could overwrite its own
    # retry, or a new recipe: SQLite reuses the id of a deleted last row.
    row = claim(db, recipe_id, Recipe.status == FETCHING, Recipe.fetch_started_at == started)
    if row is None:
        return False
    if page is None:
        row.status, row.error = FAILED, error
        db.commit()
        return False

    # Anything already here was typed while the page was loading, and typing wins.
    typed = bool(row.ingredients or row.steps)
    recipe = page.recipe
    # The host, or the page's title from an earlier try, is ours to replace; a typed one isn't.
    if row.title in (_bare_host(row.source_url)[:200], (page.title or "")[:200]):
        row.title = ((recipe and recipe.title) or page.title or row.title)[:200]
    row.site_name = (page.site_name or _bare_host(page_url))[:200]
    row.canonical_key = trusted_canonical(page.canonical, page_url)
    if recipe:
        row.ingredients = row.ingredients or recipe.ingredients
        row.steps = row.steps or recipe.steps
        row.servings = row.servings or recipe.servings
        row.yield_text = row.yield_text or recipe.yield_text
        row.total_minutes = row.total_minutes or recipe.total_minutes
        mark_ready(row)
    else:
        row.status = NEEDS_PARSING
        row.page_text = page.text

    kept = row
    if row.canonical_key and not typed:
        kept = _merge_duplicate(db, row)
    db.commit()
    return kept is row and row.status == READY


def _merge_duplicate(db: Session, row: Recipe) -> Recipe:
    """If this page was already saved through another link, keep one. Returns the kept row."""
    others = db.scalars(
        select(Recipe)
        .where(
            Recipe.canonical_key == row.canonical_key,
            Recipe.id != row.id,
            Recipe.merged_into_id.is_(None),
        )
        .order_by(Recipe.id)
    ).all()
    other = next((o for o in others if o.status == READY), others[0] if others else None)
    if other is None:
        return row
    if other.status == READY or row.status != READY:
        kept, alias = other, row
    elif other.ingredients or other.steps:
        return row  # somebody is part-way through typing the other one in
    else:
        kept, alias = row, other  # the earlier try never worked out; this one did

    _repoint(db, alias.id, kept.id)
    for earlier in db.scalars(select(Recipe).where(Recipe.merged_into_id == alias.id)):
        earlier.merged_into_id = kept.id
    alias.merged_into_id = kept.id
    alias.status = kept.status  # and no longer `fetching`, so its own fetch can't write
    alias.canonical_key = None
    alias.ingredients, alias.steps, alias.page_text, alias.error = [], [], None, None
    return kept


def _save_image(
    recipe_id: int, started: datetime | None, url: str, transport: httpx.BaseTransport | None
) -> None:
    """Best effort: a recipe without its picture is still a recipe."""
    try:
        fetched = safe_fetch.fetch(
            url, max_bytes=safe_fetch.MAX_IMAGE_BYTES, accept="image/*", transport=transport
        )
        filename = photos.store(fetched.body, None)["filename"]
    except Exception as exc:  # noqa: BLE001 -- includes whatever Pillow raises on a bad file
        log.info("No image for recipe %s: %s", recipe_id, exc)
        return
    saved = False
    try:
        with SessionLocal() as db:
            row = claim(
                db, recipe_id, Recipe.fetch_started_at == started, Recipe.image_file.is_(None)
            )
            if row is not None:
                row.image_file = filename
                db.commit()
                saved = True
    finally:
        if not saved:  # deleted or merged meanwhile; don't leave a file nothing points to
            photos.delete_file(filename)


def _decode(fetched: safe_fetch.Fetched) -> str:
    declared = httpx.Headers({"content-type": fetched.content_type})
    charset = httpx.Response(200, headers=declared).charset_encoding
    if not charset and (m := _META_CHARSET.search(fetched.body[:4096])):
        charset = m[1].decode("ascii")
    try:
        return fetched.body.decode(charset or "utf-8-sig", errors="replace")
    except (LookupError, ValueError):
        return fetched.body.decode("utf-8", errors="replace")
