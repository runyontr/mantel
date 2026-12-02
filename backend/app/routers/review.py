from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Calendar, ReviewItem

router = APIRouter(prefix="/review", tags=["review"])

HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"


class ReviewIn(BaseModel):
    title: str = Field(min_length=1, max_length=200, examples=["Picture retake day"])
    day: date
    end_day: date | None = None
    all_day: bool = True
    start_time: str | None = Field(default=None, pattern=HHMM)
    end_time: str | None = Field(default=None, pattern=HHMM)
    location: str | None = Field(default=None, max_length=300)
    target_remote_id: str | None = Field(
        default=None, max_length=255,
        description="Provider id of the calendar this was meant for, e.g. a Google calendar id.",
    )
    reason: str | None = Field(default=None, max_length=300, description="Why a person should look.")
    source_quote: str | None = Field(default=None, max_length=500)
    source_subject: str | None = Field(default=None, max_length=300)
    source_link: str | None = Field(default=None, max_length=500)
    source_key: str | None = Field(
        default=None, max_length=300,
        description="Submitter's identity for the item; a pending item with the same key is reused.",
    )


class ReviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    status: str
    title: str
    day: date
    end_day: date | None
    all_day: bool
    start_time: str | None
    end_time: str | None
    location: str | None
    target_remote_id: str | None
    calendar_id: int | None = Field(description="Our calendar matching target_remote_id, if one syncs.")
    reason: str | None
    source_quote: str | None
    source_subject: str | None
    source_link: str | None
    event_id: int | None


class AddedIn(BaseModel):
    event_id: int | None = None


def _out(db: Session, row: ReviewItem) -> ReviewOut:
    cal = None
    if row.target_remote_id:
        cal = db.scalar(
            select(Calendar.id)
            .where(Calendar.google_calendar_id == row.target_remote_id, Calendar.sync_enabled.is_(True))
            .order_by(Calendar.id.desc())
        )
    return ReviewOut.model_validate({**{c: getattr(row, c) for c in ReviewOut.model_fields if hasattr(row, c)}, "calendar_id": cal})


@router.get("", response_model=list[ReviewOut], summary="Items waiting for a person")
def list_review(status: str = Query(default="pending"), db: Session = Depends(get_db)):
    rows = db.scalars(select(ReviewItem).where(ReviewItem.status == status).order_by(ReviewItem.day, ReviewItem.id))
    return [_out(db, r) for r in rows]


@router.post(
    "",
    response_model=ReviewOut,
    status_code=201,
    summary="Queue an item for review",
    description="For automations: something found but not certain enough to add on its own. "
    "It is shown on the dashboard with Add and Skip. Re-posting a pending item with the same "
    "`source_key` returns the existing one.",
)
def add_review(payload: ReviewIn, db: Session = Depends(get_db)):
    if payload.end_day and payload.end_day < payload.day:
        raise HTTPException(400, "end_day is before day")
    if payload.source_key:
        row = db.scalar(
            select(ReviewItem).where(ReviewItem.source_key == payload.source_key, ReviewItem.status == "pending")
        )
        if row:
            return _out(db, row)
    row = ReviewItem(**payload.model_dump())
    if not row.all_day and not row.start_time:
        row.all_day = True
    db.add(row)
    db.commit()
    db.refresh(row)
    return _out(db, row)


def _resolve(db: Session, item_id: int, status: str, event_id: int | None = None) -> ReviewOut:
    row = db.get(ReviewItem, item_id)
    if not row:
        raise HTTPException(404, "no such review item")
    row.status = status
    row.event_id = event_id
    db.commit()
    db.refresh(row)
    return _out(db, row)


@router.post("/{item_id}/added", response_model=ReviewOut, summary="Mark an item added")
def mark_added(item_id: int, payload: AddedIn, db: Session = Depends(get_db)):
    return _resolve(db, item_id, "added", payload.event_id)


@router.post("/{item_id}/skip", response_model=ReviewOut, summary="Skip an item")
def skip(item_id: int, db: Session = Depends(get_db)):
    return _resolve(db, item_id, "skipped")
