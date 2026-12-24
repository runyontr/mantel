from datetime import UTC, date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    """Naive UTC: SQLite has no timezone storage, so every timestamp in the database is
    UTC without an offset and is re-tagged as UTC on the way out."""
    return datetime.now(UTC).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    color: Mapped[str] = mapped_column(String(9), nullable=False, default="#3b82f6")
    avatar_emoji: Mapped[str | None] = mapped_column(String(16))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    # The "Family" member. An event on a calendar this person owns is the household's,
    # so personal copies of the same invitation are folded into it. Nullable because
    # schema_sync can only add columns existing rows may leave empty.
    is_household: Mapped[bool | None] = mapped_column(Boolean, default=False)

    accounts: Mapped[list["LinkedAccount"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class LinkedAccount(TimestampMixin, Base):
    __tablename__ = "linked_accounts"
    __table_args__ = (UniqueConstraint("provider", "email", name="uq_provider_email"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    # "google" or "icloud". Everything downstream dispatches on this, so it is also
    # what `Event.origin` is set to for events pulled through this account.
    provider: Mapped[str] = mapped_column(String(32), default="google")
    email: Mapped[str] = mapped_column(String(255), nullable=False)

    # Google only: OAuth tokens.
    access_token_enc: Mapped[str | None] = mapped_column(Text)
    refresh_token_enc: Mapped[str | None] = mapped_column(Text)
    token_expiry: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # iCloud only. Apple has no OAuth for calendars, so the credential is an
    # app-specific password that never expires on its own -- kept in its own column
    # rather than sharing `refresh_token_enc`, which the Google refresh path reads.
    password_enc: Mapped[str | None] = mapped_column(Text)
    # Cached CalDAV calendar-home, so the two-step principal discovery does not run
    # on every sync.
    calendar_home_url: Mapped[str | None] = mapped_column(String(500))

    status: Mapped[str] = mapped_column(String(32), default="active")
    last_error: Mapped[str | None] = mapped_column(Text)

    user: Mapped[User] = relationship(back_populates="accounts")
    calendars: Mapped[list["Calendar"]] = relationship(
        back_populates="account", cascade="all, delete-orphan"
    )


class Calendar(TimestampMixin, Base):
    __tablename__ = "calendars"
    __table_args__ = (
        UniqueConstraint("linked_account_id", "google_calendar_id", name="uq_account_gcal"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    linked_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("linked_accounts.id", ondelete="CASCADE")
    )
    # Whatever the provider calls this calendar: a Google calendar id, or a CalDAV
    # collection path like /1234567890/calendars/home/. The column keeps its
    # original name because the uniqueness that stops duplicate rows lives in
    # `uq_account_gcal`, and the startup migrator cannot recreate a constraint on an
    # existing table. Read it through `remote_id` in provider-agnostic code.
    google_calendar_id: Mapped[str | None] = mapped_column(String(255))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    color_override: Mapped[str | None] = mapped_column(String(9))
    claimed_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )

    sync_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    sync_token: Mapped[str | None] = mapped_column(Text)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_error: Mapped[str | None] = mapped_column(Text)
    access_role: Mapped[str] = mapped_column(String(32), default="owner")
    # Some calendars are data for a dashboard widget rather than things to draw: the
    # school's Day rotation, the "wear orange" reminders. As all-day bars they bury the
    # week view, so they can be kept off the grid and asked for by id instead. Nullable
    # because schema_sync can only ADD a column that existing rows can leave empty.
    hide_from_grid: Mapped[bool | None] = mapped_column(Boolean, default=False)

    account: Mapped[LinkedAccount | None] = relationship(back_populates="calendars")
    claimed_by: Mapped[User | None] = relationship()
    events: Mapped[list["Event"]] = relationship(
        back_populates="calendar", cascade="all, delete-orphan"
    )

    @property
    def is_local(self) -> bool:
        return self.linked_account_id is None

    @property
    def writable(self) -> bool:
        return self.is_local or self.access_role in ("owner", "writer")

    @property
    def remote_id(self) -> str | None:
        """Provider-neutral name for `google_calendar_id`."""
        return self.google_calendar_id

    @remote_id.setter
    def remote_id(self, value: str | None) -> None:
        self.google_calendar_id = value


class Event(TimestampMixin, Base):
    __tablename__ = "events"
    __table_args__ = (
        UniqueConstraint("calendar_id", "google_event_id", name="uq_calendar_gevent"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    calendar_id: Mapped[int] = mapped_column(ForeignKey("calendars.id", ondelete="CASCADE"))
    # The provider's handle on this event. For Google, its event id. For CalDAV, the
    # resource filename inside the calendar collection ("A1B2C3.ics") -- filename
    # only, so moving a collection does not orphan every row. A recurrence override
    # that shares a resource with its master is stored as "<filename>#<recurrence-id>",
    # which keeps it unique within the calendar. See `remote_id` for the neutral name.
    google_event_id: Mapped[str | None] = mapped_column(String(1024))
    # Google's etag, or the CalDAV ETag used for If-Match on update and delete.
    google_etag: Mapped[str | None] = mapped_column(String(255))

    title: Mapped[str] = mapped_column(String(500), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    location: Mapped[str | None] = mapped_column(String(500))

    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    all_day: Mapped[bool] = mapped_column(Boolean, default=False)
    timezone: Mapped[str | None] = mapped_column(String(64))

    recurrence_rule: Mapped[str | None] = mapped_column(Text)
    recurring_event_id: Mapped[str | None] = mapped_column(String(1024))
    # The iCalendar UID, which every attendee's copy of an invitation shares while each
    # calendar gives it its own event id. It is what lets one dinner on two people's
    # calendars be drawn once. Null for rows synced before this column existed.
    ical_uid: Mapped[str | None] = mapped_column(String(1024))
    # Occurrences of `recurrence_rule` that must not be rendered, as comma-separated
    # naive-UTC ISO timestamps. Two things land here: a real EXDATE from a CalDAV
    # master, and a synthesized one for every RECURRENCE-ID override, which is stored
    # as its own row and would otherwise be drawn twice. Google never sets this --
    # it expands series itself and simply stops sending the cancelled instance.
    exdates: Mapped[str | None] = mapped_column(Text)
    # True once a recurring event has been handed to a provider that expands series
    # itself. Google does, and then returns its own instances, so the master must
    # stop being displayed or every occurrence would appear twice. CalDAV does not:
    # it hands back the master untouched, so iCloud series stay False and are
    # expanded locally. See `CalendarProvider.expands_recurrence`.
    is_master: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    # Last occurrence of a finite series, so a rule that finished years ago can be
    # excluded in SQL instead of being re-expanded on every calendar query. NULL
    # means either "not recurring" or "never ends".
    recurrence_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    status: Mapped[str] = mapped_column(String(32), default="confirmed")
    # "local", or the `provider` of the account this came from ("google"/"icloud").
    # A full resync clears only the rows the provider itself gave us, so anything
    # created here and not yet pushed survives.
    origin: Mapped[str] = mapped_column(String(16), default="local")
    sync_state: Mapped[str] = mapped_column(String(32), default="synced", index=True)
    local_updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    remote_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    calendar: Mapped[Calendar] = relationship(back_populates="events")

    @property
    def remote_id(self) -> str | None:
        """Provider-neutral name for `google_event_id`."""
        return self.google_event_id

    @remote_id.setter
    def remote_id(self, value: str | None) -> None:
        self.google_event_id = value

    @property
    def remote_etag(self) -> str | None:
        """Provider-neutral name for `google_etag`."""
        return self.google_etag

    @remote_etag.setter
    def remote_etag(self, value: str | None) -> None:
        self.google_etag = value


class DashboardWidget(TimestampMixin, Base):
    __tablename__ = "dashboard_widgets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    widget_type: Mapped[str] = mapped_column(String(64), nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0)
    size: Mapped[str] = mapped_column(String(16), default="medium")
    config: Mapped[dict] = mapped_column(JSON, default=dict)


class Photo(TimestampMixin, Base):
    """Screensaver photos. The file itself lives on disk under PHOTO_DIR; only the
    generated filename is stored, never anything the uploader controls."""

    __tablename__ = "photos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    filename: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    original_name: Mapped[str | None] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(32), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    # Optional text shown on the screensaver, e.g. what an astrophoto shows.
    caption: Mapped[str | None] = mapped_column(String(120))


class ShoppingList(TimestampMixin, Base):
    """A shared list -- groceries, chores, packing. Not per-user: the whole point
    is that anyone in the house can add to it from any screen."""

    __tablename__ = "lists"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    icon: Mapped[str | None] = mapped_column(String(16))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    items: Mapped[list["ListItem"]] = relationship(
        back_populates="list", cascade="all, delete-orphan"
    )


class ListItem(TimestampMixin, Base):
    __tablename__ = "list_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    list_id: Mapped[int] = mapped_column(ForeignKey("lists.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(String(500), nullable=False)
    checked: Mapped[bool] = mapped_column(Boolean, default=False)
    assigned_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    list: Mapped[ShoppingList] = relationship(back_populates="items")
    assigned_to: Mapped[User | None] = relationship()


class Dinner(TimestampMixin, Base):
    """What's for dinner on a night. One row per date; a night nobody has planned has no
    row. Household-wide and local to Mantel: it is not a calendar and never syncs."""

    __tablename__ = "dinners"

    # A plain local date (the home timezone's), like an all-day event's: no conversion.
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    text: Mapped[str] = mapped_column(String(200), nullable=False)
    # Not a ForeignKey: schema_sync can't add one to a table that already exists. Whatever
    # deletes or merges a recipe clears or repoints this itself; see services/recipes.py.
    recipe_id: Mapped[int | None] = mapped_column(Integer)


class Recipe(TimestampMixin, Base):
    """A recipe saved from a link or typed in. Household-wide and local to Mantel."""

    __tablename__ = "recipes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # fetching -> ready | needs_parsing (page read, no recipe data in it) | failed.
    status: Mapped[str] = mapped_column(String(16), index=True)
    title: Mapped[str] = mapped_column(String(200))
    source_url: Mapped[str | None] = mapped_column(String(2000))
    # The link as shared, normalized. Unique, so sharing it twice at once can't make two rows.
    url_key: Mapped[str | None] = mapped_column(String(2000), unique=True)
    # What the page says its own address is. Not unique: a second link to the same page is
    # only recognised after fetching it, and then becomes an alias.
    canonical_key: Mapped[str | None] = mapped_column(String(2000), index=True)
    # Set on an alias: a duplicate whose link now stands for the recipe with this id.
    merged_into_id: Mapped[int | None] = mapped_column(Integer)
    site_name: Mapped[str | None] = mapped_column(String(200))
    # A filename from services/photos.py, in the same folder as the screensaver photos.
    image_file: Mapped[str | None] = mapped_column(String(255))
    yield_text: Mapped[str | None] = mapped_column(String(200))
    error: Mapped[str | None] = mapped_column(String(300))
    servings: Mapped[int | None] = mapped_column(Integer)
    total_minutes: Mapped[int | None] = mapped_column(Integer)
    ingredients: Mapped[list] = mapped_column(JSON, default=list)  # list[str]
    steps: Mapped[list] = mapped_column(JSON, default=list)  # [{"section": str|None, "text": str}]
    # Only while needs_parsing: what the page said, to fill the recipe in from.
    page_text: Mapped[str | None] = mapped_column(Text)
    # Naive UTC. Also identifies the fetch attempt; see services/recipes.py.
    fetch_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WallNow(Base):
    """The recipe the kitchen wall is showing. Always exactly one row, id 1, made at startup."""

    __tablename__ = "wall_now"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    recipe_id: Mapped[int | None] = mapped_column(Integer)
    # Goes up each time something is shown, so showing the same recipe again is noticed and a
    # request about an earlier one can be told apart.
    seq: Mapped[int] = mapped_column(Integer, default=0)
    step: Mapped[int] = mapped_column(Integer, default=0)  # 0 = the ingredients page
    scale: Mapped[float] = mapped_column(Float, default=1.0)
    # Naive UTC. Once past, the wall counts as empty, whatever recipe_id says.
    awake_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ReviewItem(TimestampMixin, Base):
    """Something an automation found (an emailed newsletter, a flyer) but was not sure
    enough to put on a calendar by itself. It waits on the wall until a person adds it
    (through the normal event editor) or skips it. Local to Mantel; never syncs."""

    __tablename__ = "review_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    # Local dates and HH:MM wall-clock times in the home timezone, as the source gave them.
    day: Mapped[date] = mapped_column(Date, nullable=False)
    end_day: Mapped[date | None] = mapped_column(Date)
    all_day: Mapped[bool] = mapped_column(Boolean, default=True)
    start_time: Mapped[str | None] = mapped_column(String(5))
    end_time: Mapped[str | None] = mapped_column(String(5))
    location: Mapped[str | None] = mapped_column(String(300))
    # The provider calendar it was meant for (a Google calendar id), matched to one of ours
    # when shown. Empty when there is no obvious target.
    target_remote_id: Mapped[str | None] = mapped_column(String(255))
    reason: Mapped[str | None] = mapped_column(String(300))
    source_quote: Mapped[str | None] = mapped_column(String(500))
    source_subject: Mapped[str | None] = mapped_column(String(300))
    source_link: Mapped[str | None] = mapped_column(String(500))
    # The submitter's own identity for the item, so a re-run does not queue it twice.
    source_key: Mapped[str | None] = mapped_column(String(300), index=True)
    event_id: Mapped[int | None] = mapped_column(Integer)


class WeatherCache(Base):
    """Raw upstream responses, keyed by request. Kept in the database rather than
    memory so a restart doesn't leave the wall display blank until the next fetch."""

    __tablename__ = "weather_cache"

    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    payload: Mapped[str] = mapped_column(Text, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AppSetting(Base):
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
