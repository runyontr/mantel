from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import update
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Recipe, WallNow
from ..services import recipes as recipe_service
from ..timeutil import as_utc, utcnow_naive

router = APIRouter(prefix="/wall", tags=["wall"])


class WallNowOut(BaseModel):
    seq: int = Field(description="Goes up by one each time a recipe is shown.")
    recipe_id: int | None = Field(description="Null when the wall isn't showing a recipe.")
    recipe_updated_at: datetime | None = Field(
        description="Changes when the recipe does: read the recipe again."
    )
    title: str | None
    step: int = Field(description="0 is the ingredients page, 1 the first step.")
    step_count: int
    scale: float = Field(description="Multiplies the ingredient amounts; 1 is as written.")
    keep_awake: bool
    awake_until: datetime | None


class ShowIn(BaseModel):
    recipe_id: int


class WallPatch(BaseModel):
    seq: int = Field(description="The `seq` you last read.")
    step: int | None = Field(default=None, ge=0, description="Go to this step.")
    step_delta: int | None = Field(
        default=None, description="Move by this many steps instead: 1 is next, -1 is back."
    )
    scale: float | None = Field(default=None, gt=0, le=100, allow_inf_nan=False)
    keep_awake_minutes: int | None = Field(
        default=None, ge=1, le=720, description="Stay awake at least this long, e.g. for a timer."
    )


def _state(db: Session) -> WallNowOut:
    wall = db.get(WallNow, 1, populate_existing=True)
    showing = wall.recipe_id is not None and (
        wall.awake_until is not None and wall.awake_until > utcnow_naive()
    )
    recipe: Recipe | None = recipe_service.resolve(db, wall.recipe_id) if showing else None
    if recipe is None:
        return WallNowOut(
            seq=wall.seq,
            recipe_id=None,
            recipe_updated_at=None,
            title=None,
            step=0,
            step_count=0,
            scale=1.0,
            keep_awake=False,
            awake_until=None,
        )
    step_count = len(recipe.steps or [])
    return WallNowOut(
        seq=wall.seq,
        recipe_id=recipe.id,
        recipe_updated_at=as_utc(recipe.updated_at),
        title=recipe.title,
        step=min(wall.step, step_count),  # an edit can remove the step the wall is on
        step_count=step_count,
        scale=wall.scale,
        keep_awake=True,
        awake_until=as_utc(wall.awake_until),
    )


@router.get(
    "/now",
    response_model=WallNowOut,
    summary="What the wall is showing",
    description="Two hours after a recipe was shown or last touched (longer if asked for) it "
    "expires, and the wall reads as empty: `recipe_id` null and `keep_awake` false.",
)
def get_wall_now(db: Session = Depends(get_db)):
    return _state(db)


@router.put(
    "/now",
    response_model=WallNowOut,
    summary="Show a recipe on the wall",
    description="Replaces whatever is there and starts at the ingredients page, unscaled. "
    "Showing the same recipe again also raises `seq`, so the wall opens it again.",
)
def show_on_wall(payload: ShowIn, db: Session = Depends(get_db)):
    if not recipe_service.show_on_wall(db, payload.recipe_id):
        raise HTTPException(404, "Recipe not found")
    return _state(db)


@router.patch(
    "/now",
    response_model=WallNowOut,
    summary="Change step, scale or how long the wall stays awake",
    description="Steps stop at the first and last page. Any change keeps the wall awake for at "
    "least two more hours. Answers `409` if something else has been shown since `seq`, or the "
    "recipe was dismissed or has expired.",
)
def update_wall_now(payload: WallPatch, db: Session = Depends(get_db)):
    if payload.step is not None and payload.step_delta is not None:
        raise HTTPException(400, "Send step or step_delta, not both.")
    now = utcnow_naive()
    # Changes nothing, but takes the write lock, so two quick taps on Next both count.
    current = db.execute(
        update(WallNow)
        .where(
            WallNow.id == 1,
            WallNow.seq == payload.seq,
            WallNow.recipe_id.is_not(None),
            WallNow.awake_until > now,
        )
        .values(seq=WallNow.seq)
        .execution_options(synchronize_session=False)
    ).rowcount
    if not current:
        db.rollback()
        raise HTTPException(409, "The wall is no longer showing that recipe.")

    wall = db.get(WallNow, 1, populate_existing=True)
    recipe = recipe_service.resolve(db, wall.recipe_id)
    last = len(recipe.steps or []) if recipe else 0
    step = min(wall.step, last)
    if payload.step is not None:
        step = payload.step
    elif payload.step_delta is not None:
        step += payload.step_delta
    wall.step = max(0, min(step, last))
    if payload.scale is not None:
        wall.scale = payload.scale
    asked = timedelta(minutes=payload.keep_awake_minutes or 0)
    wall.awake_until = max(wall.awake_until, now + max(recipe_service.WALL_AWAKE, asked))
    db.commit()
    return _state(db)


@router.delete(
    "/now",
    status_code=204,
    summary="Take the recipe off the wall",
    description="Deletes nothing. If something else has been shown since `seq`, that stays.",
)
def dismiss_wall_now(
    seq: int = Query(description="The `seq` of what you are dismissing."),
    db: Session = Depends(get_db),
):
    db.execute(
        update(WallNow)
        .where(WallNow.id == 1, WallNow.seq == seq)
        .values(recipe_id=None, awake_until=None)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return Response(status_code=204)
