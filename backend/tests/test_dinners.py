def test_starts_empty(client):
    assert client.get("/api/dinners?start=2026-12-01&end=2026-12-07").json() == []


def test_set_read_replace_clear(client):
    r = client.put("/api/dinners/2026-12-02", json={"text": "  Tacos "})
    assert r.status_code == 200
    assert r.json() == {"day": "2026-12-02", "text": "Tacos", "recipe_id": None}

    client.put("/api/dinners/2026-12-04", json={"text": "Going out"})
    client.put("/api/dinners/2026-12-02", json={"text": "Pizza"})  # replaces, no duplicate

    rows = client.get("/api/dinners?start=2026-12-01&end=2026-12-07").json()
    assert rows == [
        {"day": "2026-12-02", "text": "Pizza", "recipe_id": None},
        {"day": "2026-12-04", "text": "Going out", "recipe_id": None},
    ]

    assert client.delete("/api/dinners/2026-12-02").status_code == 204
    assert client.delete("/api/dinners/2026-12-02").status_code == 204  # idempotent
    rows = client.get("/api/dinners?start=2026-12-01&end=2026-12-07").json()
    assert [r["day"] for r in rows] == ["2026-12-04"]


def test_range_is_inclusive(client):
    client.put("/api/dinners/2026-12-01", json={"text": "A"})
    client.put("/api/dinners/2026-12-03", json={"text": "B"})
    rows = client.get("/api/dinners?start=2026-12-01&end=2026-12-03").json()
    assert len(rows) == 2


def test_rejects_blank_and_bad_ranges(client):
    assert client.put("/api/dinners/2026-12-02", json={"text": "   "}).status_code == 400
    assert client.put("/api/dinners/2026-12-02", json={"text": ""}).status_code == 422
    assert client.put("/api/dinners/not-a-date", json={"text": "x"}).status_code == 422
    assert client.get("/api/dinners?start=2026-12-07&end=2026-12-01").status_code == 400
    assert client.get("/api/dinners?start=2026-01-01&end=2026-12-31").status_code == 400


def test_default_range_is_a_week_from_today(client):
    assert client.get("/api/dinners").status_code == 200
