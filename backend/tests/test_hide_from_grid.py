"""A calendar can feed a dashboard widget without cluttering the week and month grids."""


def _event(client, calendar_id, title, day="2026-12-02"):
    r = client.post(
        "/api/events",
        json={
            "calendar_id": calendar_id,
            "title": title,
            "start_at": f"{day}T00:00:00",
            "end_at": "2026-12-03T00:00:00",
            "all_day": True,
        },
    )
    assert r.status_code in (200, 201), r.text
    return r.json()


def _titles(client, **params):
    q = {"start": "2026-12-01T00:00:00Z", "end": "2026-12-05T00:00:00Z", **params}
    return {e["title"] for e in client.get("/api/events", params=q).json()}


def test_calendars_are_on_the_grid_by_default(client, local_calendar):
    assert local_calendar["hide_from_grid"] is False


def test_a_hidden_calendar_is_left_out_of_plain_event_lists(client, local_calendar):
    school = client.post("/api/calendars", json={"name": "School Day"}).json()
    _event(client, local_calendar["id"], "Dentist")
    _event(client, school["id"], "Day 1")

    r = client.patch(f"/api/calendars/{school['id']}", json={"hide_from_grid": True})
    assert r.status_code == 200 and r.json()["hide_from_grid"] is True

    assert _titles(client) == {"Dentist"}, "the Day event would draw as a bar on the week view"


def test_naming_a_hidden_calendar_still_returns_its_events(client, local_calendar):
    school = client.post("/api/calendars", json={"name": "School Day"}).json()
    _event(client, school["id"], "Day 1")
    client.patch(f"/api/calendars/{school['id']}", json={"hide_from_grid": True})

    assert _titles(client, calendar_ids=str(school["id"])) == {"Day 1"}, (
        "the Day box asks for the calendar by id and must still see it"
    )


def test_hiding_does_not_change_the_claim_or_syncing(client, local_calendar):
    before = client.get("/api/calendars").json()[0]
    after = client.patch(
        f"/api/calendars/{before['id']}", json={"hide_from_grid": True}
    ).json()
    assert after["claimed_by_user_id"] == before["claimed_by_user_id"]
    assert after["sync_enabled"] == before["sync_enabled"]
