from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Dinner
from ..services.providers.registry import _home_timezone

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


class DinnerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    day: date
    text: str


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
    "\"Going out\", \"Leftovers\".",
)
def set_dinner(day: date, payload: DinnerIn, db: Session = Depends(get_db)):
    text = payload.text.strip()
    if not text:
        raise HTTPException(400, "text is blank")
    row = db.get(Dinner, day)
    if row:
        row.text = text
    else:
        row = Dinner(day=day, text=text)
        db.add(row)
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
