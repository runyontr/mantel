"""One invitation on several family members' calendars is drawn once."""

from datetime import datetime, timedelta

import pytest
from fake_google import FakeGoogle, gevent

from app.models import Calendar, LinkedAccount, User
from app.services import sync_engine
from app.services.crypto import encrypt
from app.services.providers.google import GoogleProvider

WINDOW = {"start": "2026-08-01T00:00:00Z", "end": "2026-08-02T00:00:00Z"}
DINNER = dict(iCalUID="dinner-123@google.com")


@pytest.fixture
def fake(monkeypatch):
    f = FakeGoogle()
    monkeypatch.setattr(sync_engine, "provider_factory", lambda db, a: GoogleProvider(client=f))
    return f


@pytest.fixture
def family(client, db):
    """Mike, Jane and a household 'Family' member, each with their own Google calendar."""
    people = {}
    for i, (name, color, household) in enumerate(
        [("Mike", "#f97316", False), ("Jane", "#ef4444", False), ("Family", "#22c55e", True)]
    ):
        user = User(name=name, color=color, sort_order=i, is_household=household)
        db.add(user)
        db.flush()
        account = LinkedAccount(
            user_id=user.id,
            provider="google",
            email=f"{name.lower()}@example.com",
            access_token_enc=encrypt("at"),
            refresh_token_enc=encrypt("rt"),
            token_expiry=datetime.utcnow() + timedelta(hours=1),
        )
        db.add(account)
        db.flush()
        cal = Calendar(
            linked_account_id=account.id,
            google_calendar_id=f"{name.lower()}-cal",
            name=name,
            claimed_by_user_id=user.id,
            sync_enabled=True,
            access_role="owner" if name != "Jane" else "writer",
        )
        db.add(cal)
        db.flush()
        people[name] = (user, cal)
    db.commit()
    return people


def _pull(db, fake, cal, items):
    fake.pages = [(items, "tok")]
    sync_engine.pull_calendar(db, cal)


def _events(client):
    return client.get("/api/events", params=WINDOW).json()


def test_an_invitation_on_two_calendars_is_one_event_for_both(client, db, fake, family):
    (mike, mike_cal), (jane, jane_cal) = family["Mike"], family["Jane"]
    start, end = "2026-08-01T23:00:00Z", "2026-08-02T01:00:00Z"
    _pull(db, fake, mike_cal, [gevent("t1", "Date night", start, end, **DINNER)])
    _pull(db, fake, jane_cal, [gevent("m1", "Date night", start, end, **DINNER)])

    events = _events(client)
    assert [e["title"] for e in events] == ["Date night"], "the dinner was drawn twice"
    assert events[0]["user_ids"] == [mike.id, jane.id]
    assert events[0]["colors"] == ["#f97316", "#ef4444"]
    assert events[0]["calendar_id"] == mike_cal.id, "edits should go to the organizer's copy"


def test_a_family_calendar_copy_wins_over_personal_ones(client, db, fake, family):
    mike_cal, family_user, family_cal = family["Mike"][1], family["Family"][0], family["Family"][1]
    start, end = "2026-08-01T15:00:00Z", "2026-08-01T16:00:00Z"
    _pull(db, fake, family_cal, [gevent("f1", "Pool party", start, end, iCalUID="pool@x")])
    _pull(db, fake, mike_cal, [gevent("t2", "Pool party", start, end, iCalUID="pool@x")])

    events = _events(client)
    assert len(events) == 1, "a family event Mike is also invited to showed up as his too"
    assert events[0]["user_ids"] == [family_user.id]
    assert events[0]["calendar_id"] == family_cal.id


def test_events_without_a_shared_uid_are_left_alone(client, db, fake, family):
    mike_cal, jane_cal = family["Mike"][1], family["Jane"][1]
    start, end = "2026-08-01T15:00:00Z", "2026-08-01T16:00:00Z"
    _pull(db, fake, mike_cal, [gevent("t3", "Gym", start, end, iCalUID="a@x")])
    _pull(db, fake, jane_cal, [gevent("m3", "Gym", start, end, iCalUID="b@x")])

    assert len(_events(client)) == 2, "two separate gym sessions must not be merged on title"


def test_an_unclaimed_second_copy_of_a_calendar_is_dropped(client, db, fake, family):
    mike, mike_cal = family["Mike"]
    stray = Calendar(
        linked_account_id=family["Jane"][1].linked_account_id,
        google_calendar_id="mike-cal",
        name="Mike (via Jane's account)",
        claimed_by_user_id=None,
        sync_enabled=True,
        access_role="reader",
    )
    db.add(stray)
    db.commit()
    start, end = "2026-08-01T21:00:00Z", "2026-08-01T22:00:00Z"
    _pull(db, fake, mike_cal, [gevent("t4", "Drums", start, end, iCalUID="drums@x")])
    _pull(db, fake, stray, [gevent("t4", "Drums", start, end, iCalUID="drums@x")])

    events = _events(client)
    assert len(events) == 1 and events[0]["user_ids"] == [mike.id], (
        "the same calendar reached through a second account drew a grey duplicate"
    )


def test_a_resync_fills_in_the_uid_for_rows_synced_before_it_was_stored(
    client, db, fake, family
):
    mike_cal = family["Mike"][1]
    start, end = "2026-08-01T15:00:00Z", "2026-08-01T16:00:00Z"
    _pull(db, fake, mike_cal, [gevent("t5", "Old row", start, end)])
    _pull(db, fake, mike_cal, [gevent("t5", "Old row", start, end, iCalUID="old@x")])

    from app.models import Event

    assert db.query(Event).filter_by(google_event_id="t5").one().ical_uid == "old@x"


def test_a_stale_copy_without_a_uid_still_joins_its_calendar_twin(client, db, fake, family):
    family_user, family_cal = family["Family"]
    stale = Calendar(
        linked_account_id=family["Mike"][1].linked_account_id,
        google_calendar_id="family-cal",
        name="Family (via Mike's account)",
        claimed_by_user_id=None,
        sync_enabled=True,
        access_role="writer",
    )
    db.add(stale)
    db.commit()
    start, end = "2026-08-01T22:00:00Z", "2026-08-01T23:00:00Z"
    # Synced before UIDs were stored, then the calendar was unclaimed and stopped syncing.
    _pull(db, fake, stale, [gevent("d1", "Drums", start, end)])
    _pull(db, fake, family_cal, [gevent("d1", "Drums", start, end, iCalUID="drums@x")])

    events = _events(client)
    assert len(events) == 1 and events[0]["user_ids"] == [family_user.id], (
        "the old grey copy from the unclaimed twin calendar was still drawn"
    )


@pytest.fixture
def kids(db, family):
    oliver = User(name="Oliver", color="#3b82f6", sort_order=3)
    hazel = User(name="Hazel", color="#14b8a6", sort_order=4)
    db.add_all([oliver, hazel])
    db.commit()
    return oliver, hazel


@pytest.mark.parametrize("title", ["Oliver Drums with JP", "Olive Drums", "Oliver's recital"])
def test_a_family_event_that_names_a_child_takes_their_colour(
    client, db, fake, family, kids, title
):
    oliver, _ = kids
    family_cal = family["Family"][1]
    start, end = "2026-08-01T21:00:00Z", "2026-08-01T22:00:00Z"
    _pull(db, fake, family_cal, [gevent("k1", title, start, end, iCalUID="k1@x")])

    [event] = _events(client)
    assert event["user_ids"] == [oliver.id] and event["color"] == "#3b82f6"
    assert event["calendar_id"] == family_cal.id, "editing must still go to the family calendar"


def test_a_family_event_naming_both_children_is_split_between_them(
    client, db, fake, family, kids
):
    oliver, hazel = kids
    start, end = "2026-08-01T21:00:00Z", "2026-08-01T22:00:00Z"
    _pull(db, fake, family["Family"][1], [gevent("k2", "Oliver & Hazel dentist", start, end)])

    [event] = _events(client)
    assert event["user_ids"] == [oliver.id, hazel.id]
    assert event["colors"] == ["#3b82f6", "#14b8a6"]


def test_a_family_event_naming_nobody_stays_the_familys(client, db, fake, family, kids):
    family_user, family_cal = family["Family"]
    start, end = "2026-08-01T21:00:00Z", "2026-08-01T22:00:00Z"
    _pull(db, fake, family_cal, [gevent("k3", "Kids 1/2 Day", start, end)])

    [event] = _events(client)
    assert event["user_ids"] == [family_user.id] and event["color"] == "#22c55e"


def test_names_only_recolour_household_events(client, db, fake, family, kids):
    mike, mike_cal = family["Mike"]
    start, end = "2026-08-01T21:00:00Z", "2026-08-01T22:00:00Z"
    _pull(db, fake, mike_cal, [gevent("k4", "Pick up Oliver", start, end)])

    [event] = _events(client)
    assert event["user_ids"] == [mike.id], "Mike's own errand must stay Mike's"
