"""Folding the copies of one invitation into one event.

Google and iCloud give every attendee their own copy of an invitation, each with its own
event id on its own calendar. Drawn as they come, a dinner two parents are both invited to
appears twice, and a family event one of them was also invited to appears as both the
family's and theirs. The copies share an iCalendar UID, and per occurrence a start time,
which is what they are grouped on here.

Two rules, in order:
1. If any copy is on the household member's calendar, the event is the household's. It is
   shown once, as theirs, and the personal copies are dropped.
2. Otherwise it is shown once, belonging to everyone whose calendar has a copy.

Copies on calendars nobody has claimed are dropped when a claimed copy exists: an
unclaimed calendar is usually the same calendar reached through a second linked account.
"""

import re

from ..models import Event, User
from ..schemas import EventOut
from ..serializers import calendar_color, event_out


def merge_shared(
    events: list[Event], household_ids: set[int], members: list[User] | None = None
) -> list[EventOut]:
    # Two ways to recognise copies of one event, and a copy may only carry one of them:
    # the UID, and -- for the same calendar reached through a second linked account --
    # the provider's calendar and event ids. A calendar that was unclaimed stops syncing
    # but keeps its rows, which then never get a UID. Copies sharing either key are
    # joined, so a chain of them ends up in one group.
    group_of: dict[tuple, int] = {}
    groups: list[list[Event]] = []
    for ev in events:
        keys = [("row", ev.id, ev.start_at)]
        if ev.ical_uid:
            keys.append(("uid", ev.ical_uid, ev.start_at))
        cal = ev.calendar
        if cal.google_calendar_id and ev.google_event_id:
            keys.append(("remote", cal.google_calendar_id, ev.google_event_id, ev.start_at))

        found = sorted({group_of[k] for k in keys if k in group_of})
        if not found:
            groups.append([ev])
            target = len(groups) - 1
        else:
            target = found[0]
            groups[target].append(ev)
            for other in found[1:]:
                groups[target].extend(groups[other])
                groups[other] = []
                for k, g in group_of.items():
                    if g == other:
                        group_of[k] = target
        for k in keys:
            group_of[k] = target

    people = [m for m in (members or []) if m.id not in household_ids]
    return [_merge(g, household_ids, people) for g in groups if g]


def _owner(ev: Event) -> int | None:
    return ev.calendar.claimed_by_user_id


def _primary(copies: list[Event]) -> Event:
    """The copy edits go to. Writing to the organizer's copy is what Google passes on to
    everyone else; the organizer's calendar is the one with owner access."""

    def rank(ev: Event) -> tuple:
        cal = ev.calendar
        return (cal.access_role != "owner", not cal.writable, ev.id)

    return min(copies, key=rank)


def _merge(copies: list[Event], household_ids: set[int], people: list[User]) -> EventOut:
    household = [ev for ev in copies if _owner(ev) in household_ids]
    if household:
        return _named(event_out(_primary(household)), people)

    if len(copies) == 1:
        return event_out(copies[0])

    claimed = [ev for ev in copies if _owner(ev) is not None]
    if not claimed:
        return event_out(_primary(copies))

    def sort_key(ev: Event) -> tuple:
        user = ev.calendar.claimed_by
        return (user.sort_order if user else 0, _owner(ev))

    user_ids: list[int] = []
    colors: list[str] = []
    for ev in sorted(claimed, key=sort_key):
        uid = _owner(ev)
        if uid not in user_ids:
            user_ids.append(uid)
            colors.append(calendar_color(ev.calendar))

    out = event_out(_primary(claimed))
    out.user_ids = user_ids
    out.colors = colors
    return out


_WORD = re.compile(r"[A-Za-z][A-Za-z'’]*")


def _mentions(title: str, name: str) -> bool:
    """Whether a title names this person: "Oliver Drums", "Oliver's recital", or the
    slip "Olive Drums". A short word only counts in full, so "Al" is not Alice."""
    target = name.strip().lower()
    if not target:
        return False
    for word in _WORD.findall(title):
        w = re.sub(r"['’]s$", "", word.lower())
        if w == target or (len(w) >= 5 and target.startswith(w)):
            return True
    return False


def _named(out: EventOut, people: list[User]) -> EventOut:
    """A household event that names somebody is theirs to look at: their colour, their
    column, their filter chip. It stays one event on the household calendar, so editing
    it still goes there."""
    named = sorted(
        (p for p in people if _mentions(out.title, p.name)),
        key=lambda p: (p.sort_order, p.id),
    )
    if named:
        out.user_ids = [p.id for p in named]
        out.colors = [p.color for p in named]
        out.color = named[0].color
    return out
