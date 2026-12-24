from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Dinner
from ..services.providers.registry import _home_timezone
from ..services.recipes import resolve

router = APIRouter(prefix="/dinners", tags=["dinners"])

MAX_RANGE_DAYS = 62


def _today(db: Session) -> date:
    """Today where the family lives. The container's clock is UTC, which turns the
    page to tomorrow at 7 pm on the US east coast."""
    try:
        return datetime.now(ZoneInfo(_home_timezone(db))).date()
    except Exception:
        return date.today()


class DinnerIn(BaseModel):
    text: str = Field(min_length=1, max_length=200, examples=["Tacos"])
    recipe_id: int | None = Field(
        default=None,
        description="The recipe to cook. Left out, an existing link stays only if the text is "
        "unchanged; null removes it.",
    )


class DinnerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    day: date
    text: str
    recipe_id: int | None


@router.get(
    "",
    response_model=list[DinnerOut],
    summary="Dinners planned in a date range",
    description=(
        "Planned dinners from `start` to `end`, both inclusive, as local dates (YYYY-MM-DD). "
        "Nights with nothing planned are simply absent. Defaults to today and the next 6 days."
    ),
)
def list_dinners(
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    start = start or _today(db)
    end = end or start + timedelta(days=6)
    if end < start:
        raise HTTPException(400, "end is before start")
    if (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(400, f"at most {MAX_RANGE_DAYS} days at a time")
    rows = db.scalars(select(Dinner).where(Dinner.day >= start, Dinner.day <= end).order_by(Dinner.day))
    return list(rows)


@router.put(
    "/{day}",
    response_model=DinnerOut,
    summary="Set dinner for a night",
    description="Creates or replaces the dinner for that local date. Free text: a meal, "
    "\"Going out\", \"Leftovers\". Can link to a saved recipe with `recipe_id`.",
)
def set_dinner(day: date, payload: DinnerIn, db: Session = Depends(get_db)):
    text = payload.text.strip()
    if not text:
        raise HTTPException(400, "text is blank")
    row = db.get(Dinner, day)
    if row is None:
        row = Dinner(day=day, text=text)
        db.add(row)
    elif row.text != text:
        row.text = text
        row.recipe_id = None  # the old link was for the old dinner
    if "recipe_id" in payload.model_fields_set:
        row.recipe_id = payload.recipe_id
    if payload.recipe_id is not None:
        # Written before it is looked up: writing takes the lock, so the recipe can't be
        # deleted in between and leave a link to an id the next recipe will be given.
        db.flush()
        recipe = resolve(db, payload.recipe_id)
        if recipe is None:
            db.rollback()
            raise HTTPException(404, "Recipe not found")
        row.recipe_id = recipe.id
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{day}", status_code=204, summary="Clear dinner for a night")
def clear_dinner(day: date, db: Session = Depends(get_db)):
    row = db.get(Dinner, day)
    if row:
        db.delete(row)
        db.commit()
    return Response(status_code=204)
