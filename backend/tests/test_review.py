ITEM = {
    "title": "Picture retake day",
    "day": "2026-12-09",
    "target_remote_id": "kid@gmail.com",
    "reason": "not sure (55%)",
    "source_key": "2026-12-09|kid@gmail.com|picture retake",
}


def test_queue_list_and_resolve(client):
    r = client.post("/api/review", json=ITEM)
    assert r.status_code == 201
    item = r.json()
    assert item["status"] == "pending" and item["all_day"] is True and item["calendar_id"] is None

    # Same key while pending: no duplicate.
    assert client.post("/api/review", json=ITEM).json()["id"] == item["id"]
    assert len(client.get("/api/review").json()) == 1

    done = client.post(f"/api/review/{item['id']}/added", json={"event_id": 42}).json()
    assert done["status"] == "added" and done["event_id"] == 42
    assert client.get("/api/review").json() == []
    assert len(client.get("/api/review?status=added").json()) == 1

    # Once resolved, the same key can be queued again (a later resend).
    again = client.post("/api/review", json=ITEM).json()
    assert again["id"] != item["id"]
    assert client.post(f"/api/review/{again['id']}/skip").json()["status"] == "skipped"


def test_matches_a_synced_calendar(client, local_calendar, db):
    from app.models import Calendar

    cal = db.get(Calendar, local_calendar["id"])
    cal.google_calendar_id = "kid@gmail.com"
    cal.sync_enabled = True
    db.commit()
    assert client.post("/api/review", json=ITEM).json()["calendar_id"] == cal.id


def test_validation(client):
    assert client.post("/api/review", json={**ITEM, "end_day": "2026-12-01"}).status_code == 400
    assert client.post("/api/review", json={**ITEM, "start_time": "9am"}).status_code == 422
    timed_without_time = client.post("/api/review", json={**ITEM, "source_key": None, "all_day": False}).json()
    assert timed_without_time["all_day"] is True
    assert client.post("/api/review/999/skip").status_code == 404
